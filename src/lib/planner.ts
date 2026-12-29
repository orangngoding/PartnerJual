import {
  ensure,
  simulate,
  paramsValid,
  type Params,
  type Cart,
} from "./domain.ts";

// Only bounded facts from the synthetic scenario enter this adapter.
export type Step = { call: string; trace: string };
const schema = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  },
});
type Tool = ReturnType<typeof schema>;
type Args = Record<string, unknown>;
type Workflow = {
  tools: Tool[];
  system: string;
  request: string;
  run: (i: number, args: Args) => unknown;
};
async function runWorkflow(
  flow: Workflow,
  key: string,
  model: string,
  transport: typeof fetch,
) {
  const metrics: Step[] = [];
  const { tools } = flow;
  const messages: object[] = [
    {
      role: "system",
      content:
        "Call exactly one function each turn in the requested order. No text. " +
        flow.system,
    },
    { role: "user", content: flow.request },
  ];
  const signal = AbortSignal.timeout(12000);
  for (let i = 0; i < tools.length; i++) {
    const resp = await transport(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          tools,
          tool_choice: "required",
          parallel_tool_calls: false,
          temperature: 0,
          max_completion_tokens: 500,
        }),
      },
    );
    ensure(resp.ok, "Penyedia tidak tersedia.");
    const body = await resp.json();
    const calls = body.choices?.[0]?.message?.tool_calls;
    const call = calls?.[0];
    ensure(
      calls?.length === 1 && call?.function?.name === tools[i].function.name,
      "Urutan alat tidak sah.",
    );
    const args = JSON.parse(call.function.arguments);
    const names = tools[i].function.parameters.required;
    ensure(
      args &&
        typeof args === "object" &&
        !Array.isArray(args) &&
        Object.keys(args).length === names.length &&
        names.every((k) => Object.hasOwn(args, k)),
      "Argumen alat tidak sah.",
    );
    const data = flow.run(i, args);
    metrics.push({
      call: tools[i].function.name,
      trace: safeTrace(body.id ?? call.id),
    });
    messages.push({ role: "assistant", content: null, tool_calls: [call] });
    messages.push({
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify(data),
    });
  }
  return metrics;
}
export async function planWithModel(
  p: Params,
  key: string,
  model: string,
  transport = fetch,
) {
  ensure(paramsValid(p), "Input tidak valid.");
  let result: ReturnType<typeof simulate> | undefined;
  return runWorkflow(
    {
      tools: [
        schema(
          "read_supply_context",
          "Read synthetic stock, lead times and purchase constraints.",
        ),
        schema(
          "simulate_supply",
          "Calculate and return seven options with their constraints.",
        ),
        schema(
          "draft_po",
          "Propose the best valid option_ref or NONE when none valid. No dispatch.",
          { option_ref: { type: "string" } },
        ),
      ],
      system:
        "First read_supply_context, then simulate_supply. Finally draft_po with the best valid option_ref (use its id) or NONE. For target prefer largest quantity then lowest cost. For hemat prefer lowest cost. Break ties by shortest lead time.",
      request:
        "Prepare a draft for the current store simulation. Do not send it.",
      run(i, args) {
        if (i === 0)
          return {
            ...p,
            stock: 5,
            demandPerDay: 2,
            horizonDays: 5,
            target: 15,
          };
        if (i === 1) {
          result = simulate(p);
          return result.rows;
        }
        ensure(
          result && args.option_ref === (result.best?.id ?? "NONE"),
          "Opsi tidak memenuhi kebijakan.",
        );
        return "verified";
      },
    },
    key,
    model,
    transport,
  );
}
export async function cartWithModel(
  cart: Cart,
  text: string,
  expected: Cart,
  key: string,
  model: string,
  transport = fetch,
) {
  // Reconstruct the example from a closed grammar. Never forward free-form input.
  const parts = text
    .trim()
    .match(
      /^jadi (10|[1-9]) arabika total, hapus gula\. maksimal ([1-9]\d{1,2}) ribu\. jangan bayar dulu\.$/i,
    );
  ensure(parts, "Gunakan pola baku untuk percobaan model.");
  return runWorkflow(
    {
      tools: [
        schema(
          "read_cart_context",
          "Read the current synthetic cart and unit prices in IDR.",
        ),
        schema(
          "apply_cart_patch",
          "Propose final absolute quantities, no payment.",
          { coffee: { type: "integer" }, sugar: { type: "integer" } },
        ),
      ],
      system:
        "First read_cart_context then apply_cart_patch. Arabika means coffee. Hapus gula means remove sugar. Respect the total cap. Do not add to the requested total.",
      request:
        "Jadi " +
        parts[1] +
        " Arabika total, hapus gula. Maksimal " +
        parts[2] +
        " ribu. Jangan bayar dulu.",
      run(i, args) {
        if (i === 0)
          return {
            coffee: cart.coffee,
            sugar: cart.sugar,
            unitPrice: { coffee: 80000, sugar: 20000 },
          };
        ensure(
          args.coffee === expected.coffee && args.sugar === expected.sugar,
          "Koreksi tidak sesuai.",
        );
        return "verified";
      },
    },
    key,
    model,
    transport,
  );
}

import { evaluate, examples, routes, type Trial } from "./lab.ts";
// The model chooses one of six internal routes. It has no external write tool.
export async function routeWithModel(
  trial: Trial,
  key: string,
  model: string,
  transport = fetch,
) {
  const answer = evaluate(trial);
  const [name, label, , , flag] = examples[trial.index];
  const names = Object.keys(routes) as (keyof typeof routes)[];
  const response = await transport(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        tools: names.map((n) => schema("case_" + n, routes[n])),
        tool_choice: "required",
        parallel_tool_calls: false,
        temperature: 0,
        max_completion_tokens: 500,
        messages: [
          {
            role: "system",
            content:
              "Pilih satu fungsi berdasarkan kasus dan hasil pemeriksaan tepercaya. Tidak boleh melakukan transaksi. review untuk keputusan pemilik, draft untuk usulan yang aman, hold untuk blokir, follow untuk cek nanti, report untuk hasil informatif, close untuk pengingat yang sudah selesai.",
          },
          {
            role: "user",
            content: JSON.stringify({
              name,
              label,
              value: trial.value,
              flag,
              checked: trial.flag,
              fact: answer.fact,
              advice: answer.detail,
            }),
          },
        ],
      }),
    },
  );
  ensure(response.ok, "Model tidak tersedia.");
  const body = await response.json(),
    calls = body.choices?.[0]?.message?.tool_calls;
  const fn = calls?.[0]?.function;
  ensure(
    Array.isArray(calls) &&
      calls.length === 1 &&
      fn?.name === "case_" + answer.route,
    "Pilihan ditolak kebijakan.",
  );
  const args = JSON.parse(fn.arguments);
  ensure(
    args &&
      typeof args === "object" &&
      !Array.isArray(args) &&
      !Object.keys(args).length,
    "Argumen tidak sah.",
  );
  return [
    { call: fn.name as string, trace: safeTrace(body.id ?? calls[0].id) },
  ];
}
function safeTrace(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value)
    ? value
    : "id-unavailable";
}
