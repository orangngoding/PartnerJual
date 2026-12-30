"""Bounded read-only synthetic catalog domain for read-tool proof (kopi-v8.0)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict

SCENARIO_VERSION = "kopi-v8.0"


@dataclass(frozen=True, slots=True)
class _SyntheticSkuRecord:
    sku: str
    name: str
    unit: str
    price_idr: int
    on_hand: int
    reserved: int
    allocated: int
    min_stock: int
    aliases: tuple[str, ...]

    def __post_init__(self) -> None:
        if self.price_idr < 0 or self.on_hand < 0 or self.reserved < 0 or self.allocated < 0:
            raise ValueError("Nilai stok dan harga harus nonnegatif.")
        if self.reserved + self.allocated > self.on_hand:
            raise ValueError("Invarian stok dilanggar: reserved + allocated > on_hand.")

    @property
    def available_stock(self) -> int:
        return self.on_hand - self.reserved - self.allocated

    @property
    def stock_status(self) -> Literal["TERSEDIA", "MENIPIS", "HABIS"]:
        avail = self.available_stock
        if avail == 0:
            return "HABIS"
        if avail <= self.min_stock:
            return "MENIPIS"
        return "TERSEDIA"


# Read-only synthetic Kopi Nusantara catalog matching src/lib/domain.ts.
# Never includes COGS, supplier pricing, or buyer VIP/Regular tiers (without buyer tier labels).
_SYNTHETIC_CATALOG: tuple[_SyntheticSkuRecord, ...] = (
    _SyntheticSkuRecord(
        sku="AR250",
        name="Kopi Arabika 250 g",
        unit="bungkus",
        price_idr=80000,
        on_hand=10,
        reserved=0,
        allocated=0,
        min_stock=5,
        aliases=("arabika", "kopi", "kopi arabika", "ar250"),
    ),
    _SyntheticSkuRecord(
        sku="GA200",
        name="Gula Aren 200 g",
        unit="bungkus",
        price_idr=20000,
        on_hand=15,
        reserved=0,
        allocated=0,
        min_stock=2,
        aliases=("gula", "aren", "gula aren", "ga200"),
    ),
)


class CatalogItemPublic(BaseModel):
    """Buyer-safe public catalog projection (integer IDR, no COGS/supplier/tier)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    sku: str
    name: str
    unit: str
    price_idr: int
    available_stock: int
    stock_status: Literal["TERSEDIA", "MENIPIS", "HABIS"]


class CatalogSearchResult(BaseModel):
    """Bounded read-only catalog search output."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    scenario_version: str
    query: str
    total_matched: int
    items: list[CatalogItemPublic]


def search_synthetic_catalog(query: str, max_results: int = 5) -> CatalogSearchResult:
    """Pure read-only search: exact SKU first, then alias, then name substring."""
    if not isinstance(query, str) or not query.strip():
        raise ValueError("Kata kunci pencarian katalog tidak boleh kosong.")
    if isinstance(max_results, bool) or not isinstance(max_results, int) or not (1 <= max_results <= 5):
        raise ValueError("max_results harus bilangan bulat antara 1 dan 5.")

    needle = query.strip().lower()
    ranked: list[tuple[int, _SyntheticSkuRecord]] = []
    for record in _SYNTHETIC_CATALOG:
        if record.sku.lower() == needle:
            ranked.append((0, record))
        elif any(alias == needle or needle in alias for alias in record.aliases):
            ranked.append((1, record))
        elif needle in record.name.lower() or needle in record.sku.lower():
            ranked.append((2, record))

    ranked.sort(key=lambda pair: (pair[0], pair[1].sku))
    matched_records = [record for _, record in ranked]
    items = [
        CatalogItemPublic(
            sku=rec.sku,
            name=rec.name,
            unit=rec.unit,
            price_idr=rec.price_idr,
            available_stock=rec.available_stock,
            stock_status=rec.stock_status,
        )
        for rec in matched_records[:max_results]
    ]
    return CatalogSearchResult(
        scenario_version=SCENARIO_VERSION,
        query=query.strip(),
        total_matched=len(matched_records),
        items=items,
    )
