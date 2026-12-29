import { paramsValid, int, type Action } from "./domain.ts";
import { evaluate } from "./lab.ts";
function shape(o: unknown, keys: string[]) {
  return (
    !!o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === keys.length &&
    keys.every((k) => Object.hasOwn(o, k))
  );
}
export function validateAction(a: Action) {
  if (!a || typeof a.type !== "string") return false;
  const of = (...keys: string[]) => shape(a, ["type", ...keys]);
  switch (a.type) {
    case "reset":
      return (
        of("scenario") &&
        ["start", "revision", "claim", "original"].includes(a.scenario)
      );
    case "transfer":
    case "checkout":
      return (
        (a.type === "checkout"
          ? of("cart", "optin") && typeof a.optin === "boolean"
          : of("cart")) &&
        shape(a.cart, ["coffee", "sugar"]) &&
        int(a.cart.coffee, 0, 10) &&
        int(a.cart.sugar, 0, 15)
      );
    case "correct":
    case "message":
      return (
        of("text") &&
        typeof a.text === "string" &&
        a.text.length <= (a.type === "correct" ? 200 : 400)
      );
    case "plan":
      return (
        of("params") &&
        shape(a.params, ["budget", "lead", "freight", "priority"]) &&
        paramsValid(a.params)
      );
    case "reject":
      return (
        of("reason") && typeof a.reason === "string" && a.reason.length <= 180
      );
    case "receive":
      return of("qty") && int(a.qty, 1, 10);
    case "lab":
      if (!of("trial") || !shape(a.trial, ["index", "value", "flag"]))
        return false;
      try {
        evaluate(a.trial);
        return true;
      } catch {
        return false;
      }
    default:
      return (
        of() &&
        [
          "pay",
          "replay",
          "deliver",
          "claim",
          "replace",
          "handoff",
          "approve",
          "cancel",
        ].includes(a.type)
      );
  }
}
export type Command = {
  revision: number;
  generation: string;
  action: Action;
  useModel?: boolean;
};
export function validInput(c: Command) {
  return (
    shape(c, [
      "revision",
      "generation",
      "action",
      ...(c && Object.hasOwn(c, "useModel") ? ["useModel"] : []),
    ]) &&
    int(c.revision, 1, Number.MAX_SAFE_INTEGER) &&
    typeof c.generation === "string" &&
    /^[a-f0-9-]{36}$/i.test(c.generation) &&
    validateAction(c.action) &&
    (c.useModel === undefined ||
      c.useModel === false ||
      (c.useModel === true &&
        ["lab", "plan", "correct"].includes(c.action.type)))
  );
}
export function localOnly(
  host: string | null,
  origin: string | null,
  post: boolean,
) {
  return (
    !!host &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$/.test(host) &&
    ((!post && origin === null) ||
      origin === "http://" + host ||
      origin === "https://" + host)
  );
}
export async function readBounded(body: ReadableStream<Uint8Array> | null) {
  const reader = body?.getReader();
  if (!reader) return "";
  const bytes = new Uint8Array(2200);
  let count = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (count + value.byteLength > bytes.length) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, count);
    count += value.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(0, count),
  );
}
