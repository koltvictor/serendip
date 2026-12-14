from serendip.city.parse import floor_and_line, label_from_address, party_flags, unit_bbl


def test_unit_bbl():
    assert unit_bbl("194", "1507") == "1001941507"


def test_floor_and_line():
    assert floor_and_line("4A") == (4, "A")
    assert floor_and_line("11C") == (11, "C")
    assert floor_and_line("S11C") == (11, "C")
    assert floor_and_line("525") == (5, "25")
    assert floor_and_line("1204") == (12, "04")
    assert floor_and_line("PH29B") == (None, None)
    assert floor_and_line("TH1") == (None, None)
    assert floor_and_line("M1") == (None, None)
    assert floor_and_line(None) == (None, None)


def test_label_from_address():
    assert label_from_address("46 LISPENARD STREET, 4A") == "4A"
    assert label_from_address("46 LISPENARD STREET") is None


def test_party_flags_same_party_and_executor():
    f = party_flags([{"name": "SMITH, JOHN"}], [{"name": "SMITH, JANE", "state": "NY", "zip": "10013"}])
    assert f["same_party"] and not f["executor"] and f["grantee_outside_nyc"] is False
    f = party_flags([{"name": "ESTATE OF DOE, JANE"}], [{"name": "ROE, RICHARD", "state": "CA", "zip": "94110"}])
    assert f["executor"] and not f["same_party"] and f["grantee_outside_nyc"] is True


def test_party_flags_referee_and_developer_key():
    f = party_flags([{"name": "JOHN Q PUBLIC, AS REFEREE"}], [{"name": "BANK OF X N A"}])
    assert f["referee"]
    a = party_flags([{"name": "CHARLTON OWNER LLC"}], [{"name": "ROE, RICHARD"}])
    b = party_flags([{"name": "Charlton Owner, L.L.C."}], [{"name": "DOE, JANE"}])
    assert a["grantor_keys"] and a["grantor_keys"] != [] and not a["same_party"]
    assert b["grantor_keys"]  # entity detected despite punctuation


def test_scope_keeps_battery_park_city_out():
    from serendip.city.parse import scope_where

    where = scope_where()
    assert "(neighborhood='TRIBECA' AND nta in('MN0102'))" in where
    assert "(neighborhood='FINANCIAL' AND nta in('MN0101'))" in where
    assert "(neighborhood='SOUTHBRIDGE' AND nta in('MN0101'))" in where
    assert "neighborhood='TRIBECA' AND nta in('MN0101'" not in where
