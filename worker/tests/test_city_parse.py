from serendip.city.parse import floor_and_line, label_from_address, party_flags, unit_bbl


def test_unit_bbl():
    assert unit_bbl("194", "1507") == "1001941507"


def test_floor_and_line():
    assert floor_and_line("4A") == (4, "A")
    assert floor_and_line("11C") == (11, "C")
    assert floor_and_line("S11C") == (11, "C")
    assert floor_and_line("525") == (5, "25")
    assert floor_and_line("1204") == (12, "04")
    assert floor_and_line("PH29B") == (29, "B")
    assert floor_and_line("PH53G") == (53, "G")
    assert floor_and_line("PH3") == (None, None)  # one digit: the penthouse's number, not its floor
    assert floor_and_line("PH-A") == (None, None)
    assert floor_and_line("5-E") == (5, "E")
    assert floor_and_line("36M/N") == (36, "M")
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


def test_street_address_drops_the_unit():
    from serendip.city.parse import street_address

    assert street_address("25 ANN STREET, 10") == "25 ANN STREET"
    assert street_address("105  NASSAU   STREET") == "105 NASSAU STREET"
    assert street_address(None) is None and street_address(" , 4B") is None


def test_clean_addresses_collapses_spellings_and_truncations():
    from serendip.city.parse import address_key, clean_addresses

    assert address_key("37 East 12th Street") == address_key("37 EAST 12 STREET") == "37EAST12ST"
    assert address_key("125 GREENWICH STREE") == address_key("125 Greenwich St.") == "125GREENWICHST"
    assert address_key("160 W 12TH STREET") == address_key("160 WEST 12 STREE") == "160WEST12ST"
    assert address_key("18-20 PINE STREET") == "18-20PINEST"
    main, aka = clean_addresses("155 WEST 11 STREET", [
        "155 WEST 11TH STREET", "155 W 11TH STREET", "141 W 11", "141 WEST 11TH STREET", "160 WEST 12TH STREE"])
    assert main == "155 WEST 11TH STREET"
    assert aka == ["155 WEST 11TH STREET", "141 WEST 11TH STREET", "160 WEST 12TH STREET"]
    main, aka = clean_addresses("88 GREENWICH STRET", ["88 GREENWICH STREET", "13-21 RECTOR STREET"])
    assert main == "88 GREENWICH STREET" and aka == ["88 GREENWICH STREET", "13-21 RECTOR STREET"]


def test_tidy_spelling_repairs_truncations_but_keeps_saint():
    from serendip.city.parse import tidy_spelling

    assert tidy_spelling("160 W 12TH STREE") == "160 WEST 12TH STREET"
    assert tidy_spelling("88 GREENWICH STRET") == "88 GREENWICH STREET"
    assert tidy_spelling("41 7 AV SOUTH") == "41 7 AV SOUTH"  # type not last: left alone
    assert tidy_spelling("10 ST LUKES PL") == "10 ST LUKES PLACE"


def test_owner_kind_keeps_only_the_kind():
    from serendip.city.parse import owner_kind

    assert owner_kind("DOE, JANE") == "individual"
    assert owner_kind("SMITH FAMILY REVOCABLE TRUST") == "trust"
    assert owner_kind("JONES, ROBERT TRSTE") == "trust"
    assert owner_kind("100 BARCLAY OWNER LLC") == "company"
    assert owner_kind("") is None and owner_kind(None) is None


def test_signals_liens_long_held_and_developer():
    from datetime import date
    from serendip.city.signals import History, open_lien_since, unit_signals

    h = History(liens=[(date(2023, 1, 5), "lien")])
    assert open_lien_since(h, date(2026, 1, 1)) == date(2023, 1, 5)
    h.liens.append((date(2024, 6, 1), "release"))
    assert open_lien_since(h, date(2026, 1, 1)) is None
    assert open_lien_since(h, date(2024, 1, 1)) == date(2023, 1, 5)  # as of before the release
    assert open_lien_since(History(liens=[(date(2018, 1, 1), "lien")]), date(2026, 1, 1)) is None  # lapsed

    held = History(deeds=[date(2005, 3, 1)], mortgages=[date(2005, 3, 1)])
    s = unit_signals(held, date(2026, 1, 1), 1990, "individual")
    assert "long_held" in s and s["long_held"]["since"] == date(2005, 3, 1)
    assert "long_held" not in unit_signals(held, date(2026, 1, 1), 1990, "company")
    held.mortgages.append(date(2020, 1, 1))  # refinanced recently: not a signal
    assert "long_held" not in unit_signals(held, date(2026, 1, 1), 1990, "individual")
    # Pre-2003 building, no deed in the records: held at least since 2003.
    assert unit_signals(History(), date(2026, 1, 1), 1925, "trust")["long_held"]["before_records"] is True

    assert "developer_unsold" in unit_signals(History(), date(2026, 1, 1), 2018, "company")
    assert "developer_unsold" not in unit_signals(History(), date(2026, 1, 1), 2024, "company")  # too new


def test_shops_and_parking_are_not_residential():
    from serendip.city.parse import NON_RESIDENTIAL_LABEL, UNIT_CLASSES

    assert "R8" not in UNIT_CLASSES and "RR" not in UNIT_CLASSES and "R4" in UNIT_CLASSES
    assert all(NON_RESIDENTIAL_LABEL.match(x) for x in ("COMM", "Retail 1", "PARKING", "CF"))
    assert not any(NON_RESIDENTIAL_LABEL.match(x) for x in ("12C", "PHA", "4F", "CANAL"))


def test_scope_takes_tribeca_filed_under_other_labels_only_inside_tribeca():
    from serendip.city.parse import NEIGHBORHOODS, scope_where
    w = scope_where()
    assert "(neighborhood='CIVIC CENTER' AND nta in('MN0102'))" in w
    assert "(neighborhood='CHINATOWN' AND nta in('MN0102'))" in w
    assert NEIGHBORHOODS["CIVIC CENTER"] == NEIGHBORHOODS["CHINATOWN"] == "TriBeCa"
    assert "LITTLE ITALY" not in NEIGHBORHOODS


def test_full_floor_buildings_number_units_by_floor():
    from serendip.city.parse import full_floor_floors
    nassau = {f"b{n}": str(n) for n in range(2, 11)}  # 105 Nassau: units 2 to 10 in a 10-floor building
    assert full_floor_floors(nassau, 10) == {f"b{n}": n for n in range(2, 11)}
    assert full_floor_floors({**nassau, "ph": "PH"}, 11)["b7"] == 7  # a penthouse doesn't stop it
    assert full_floor_floors(nassau, 6) == {}  # unit 10 can't be on floor 10 of a 6-floor building
    assert full_floor_floors(nassau, None) == {}  # floor count unknown: leave it
    assert full_floor_floors({"a": "2", "b": "3", "c": "4A"}, 10) == {}  # not one apartment per floor
    assert full_floor_floors({"a": "2", "b": "2"}, 10) == {}  # a number used twice
    assert full_floor_floors({"a": "3"}, 10) == {}  # one unit tells us nothing


def test_rows_without_an_area_code_are_placed_by_block():
    # 153 Chambers #5 sold for $5.65M in July 2023; the city left that row's area code blank.
    from serendip.city.parse import in_scope_blocks
    rows = [
        {"block": "140", "neighborhood": "TRIBECA", "nta": "MN0102", "lot": "1304", "sale_price": "1950000"},
        {"block": "140", "neighborhood": "TRIBECA", "nta": None, "lot": "1305", "sale_price": "5650000"},
        {"block": "999", "neighborhood": "TRIBECA", "nta": None, "lot": "1001", "sale_price": "2000000"},
    ]
    kept, blocks = in_scope_blocks(rows)
    assert [r["lot"] for r in kept] == ["1304", "1305"]
    assert blocks == {140: "TRIBECA"}


def test_penthouses_without_a_floor_go_on_the_top_floor():
    from serendip.city.parse import is_penthouse, top_floors
    labels = {"a": "10A", "b": "11B", "ph": "PH-A", "phb": "PHB", "ph29": "PH29B", "th": "TH1"}
    floors = {"a": 10, "b": 11, "ph": None, "phb": None, "ph29": 29, "th": None}
    assert top_floors(labels, floors, 12) == {"ph": 29, "phb": 29}  # the highest known floor beats the count
    assert top_floors(labels, {**floors, "ph29": None}, 12) == {"ph": 12, "phb": 12, "ph29": 12}
    assert top_floors({"ph": "PH"}, {"ph": None}, None) == {}  # nothing to place it by
    assert is_penthouse("Penthouse") and is_penthouse("PH 2") and not is_penthouse("TH1") and not is_penthouse("4A")


def test_recent_deeds_with_no_city_sale_become_sales():
    from datetime import date
    from serendip.city.load import deed_only_sales
    deed = lambda day, amount=2_000_000, doc_type="DEED", percent=100: {
        "document_date": day, "amount": amount, "doc_type": doc_type, "percent": percent, "recorded_date": day}
    deeds_by_lot = {(100, 1001): [("fresh", deed(date(2026, 11, 20)), ""),        # after the city's file: a sale
                                  ("old", deed(date(2021, 5, 1)), ""),            # old, unmatched: left out
                                  ("matched", deed(date(2026, 10, 5)), "")],      # the city has it
                    (100, 1002): [("cheap", deed(date(2026, 11, 2), amount=10), ""),
                                  ("corr", deed(date(2026, 11, 2), doc_type="CORRD"), ""),
                                  ("part", deed(date(2026, 11, 2), percent=50), ""),
                                  ("pp", deed(date(2026, 11, 2)), "P"),
                                  ("two", deed(date(2026, 11, 2)), "")]}
    bbls = {(100, 1001): "1001001001", (100, 1002): "1001001002"}
    city = {"1001001001": [date(2026, 10, 1)]}
    found = deed_only_sales(deeds_by_lot, {"two": 2}, bbls, city, city_end=date(2026, 10, 30))
    assert [(b, d) for b, d, _m in found] == [("1001001001", "fresh")]
