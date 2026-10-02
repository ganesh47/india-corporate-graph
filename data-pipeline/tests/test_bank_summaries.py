import json

import pytest

from generate_bank_aggregates import DEFAULT_INPUT, generate_bank_aggregates


def test_all_pinned_banks_have_dated_summaries_with_accounting_bases(tmp_path):
    frame = generate_bank_aggregates(tmp_path)
    pinned = {"SBIN.NS", "HDFCBANK.NS", "ICICIBANK.NS", "AXISBANK.NS", "KOTAKBANK.NS", "CANBK.NS", "PNB.NS", "BANKBARODA.NS", "UNIONBANK.NS"}
    assert pinned <= set(frame.node_id)
    assert not frame.node_id.duplicated().any()
    assert frame.set_index("node_id").loc["AXISBANK.NS", "advances_basis"] == "net advances"
    assert frame.currency.eq("INR").all()
    assert frame.period_end_date.eq("2025-03-31").all()
    assert frame.evidence_locator.str.len().gt(0).all()


@pytest.mark.parametrize("field,value", [("advances_cr", float("inf")), ("net_npa_pct", 99), ("currency", "USD"), ("period_end_date", "unknown")])
def test_invalid_bank_values_cannot_be_published(tmp_path, field, value):
    data = json.loads(DEFAULT_INPUT.read_text())
    data["banks"][0][field] = value
    source = tmp_path / "input.json"
    source.write_text(json.dumps(data))
    with pytest.raises(ValueError):
        generate_bank_aggregates(tmp_path / "output", source)
