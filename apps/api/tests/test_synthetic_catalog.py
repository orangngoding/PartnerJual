import json
import pytest

from app.domain.synthetic_catalog import (
    SCENARIO_VERSION,
    CatalogSearchResult,
    search_synthetic_catalog,
)


def test_exact_sku_lookup_returns_ar250_with_integer_idr_and_stock_invariant():
    result = search_synthetic_catalog("ar250", max_results=5)
    assert isinstance(result, CatalogSearchResult)
    assert result.scenario_version == SCENARIO_VERSION
    assert result.total_matched == 1
    assert len(result.items) == 1

    item = result.items[0]
    assert item.sku == "AR250"
    assert item.name == "Kopi Arabika 250 g"
    assert item.unit == "bungkus"
    assert item.price_idr == 80000
    assert isinstance(item.price_idr, int) and not isinstance(item.price_idr, bool)
    assert item.available_stock == 10
    assert item.stock_status == "TERSEDIA"


def test_alias_and_substring_search_returns_bounded_results():
    coffee = search_synthetic_catalog("arabika", max_results=5)
    assert [item.sku for item in coffee.items] == ["AR250"]

    sugar = search_synthetic_catalog("gula", max_results=5)
    assert [item.sku for item in sugar.items] == ["GA200"]
    assert sugar.items[0].price_idr == 20000
    assert sugar.items[0].available_stock == 15

    all_items = search_synthetic_catalog("250", max_results=1)
    assert len(all_items.items) == 1

    capped = search_synthetic_catalog("g", max_results=1)
    assert len(capped.items) == 1
    assert capped.total_matched == 2


def test_public_projection_never_exposes_cogs_supplier_or_vip_tiers():
    result = search_synthetic_catalog("g", max_results=5)
    dumped = json.dumps(result.model_dump()).lower()
    for forbidden in ("cogs", "cost", "50000", "supplier", "pemasok", "margin", "vip", "regular"):
        assert forbidden not in dumped


def test_invalid_bounds_and_unknown_query_behave_safely():
    empty = search_synthetic_catalog("matcha", max_results=5)
    assert empty.items == []
    assert empty.total_matched == 0

    with pytest.raises(ValueError):
        search_synthetic_catalog("AR250", max_results=0)
    with pytest.raises(ValueError):
        search_synthetic_catalog("AR250", max_results=6)
    with pytest.raises(ValueError):
        search_synthetic_catalog("AR250", max_results=True)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        search_synthetic_catalog("   ", max_results=5)
