"""Public checks, from rows shaped like the city's (copied from real API responses, names never fetched)."""

from datetime import date

from serendip.city import checks

TODAY = date(2026, 12, 14)


def test_condo_number_matches_dof_format():
    assert checks.condo_number("1137") == "101137"
    assert checks.condo_number("2442") == "102442"
    assert checks.condo_number("") is None
    assert checks.condo_number("0") is None


def test_flood_and_landmark():
    west = {"firm07_flag": "1", "pfirm15_flag": "1", "landmark": "INDIVIDUAL AND INTERIOR LANDMARK"}
    assert checks.flood_check(west) == {"level": "watch", "map_2007": True, "map_2015": True}
    assert checks.landmark_check(west)["level"] == "note"
    ann = {"firm07_flag": None, "pfirm15_flag": None}
    assert checks.flood_check(ann)["level"] == "clear"
    assert checks.landmark_check(ann) == {"level": "clear", "landmark": None, "district": None}


def test_soft_sites_skip_condos_landmarks_districts_and_built_lots():
    lots = [
        # 19 Ann Street: 691 sq ft lot, room under 20,000 sq ft
        {"bbl": "1000900022", "address": "19 ANN STREET", "bldgclass": "G9", "builtfar": "3.0",
         "residfar": "10.0", "commfar": "15.0", "facilfar": "15.0", "lotarea": "691"},
        # a big, mostly empty lot
        {"bbl": "1000900030", "address": "1 EMPTY STREET", "bldgclass": "G7", "builtfar": "0.5",
         "residfar": "10.0", "commfar": "15.0", "facilfar": "15.0", "lotarea": "5000", "ownertype": "P"},
        # same, but in a historic district
        {"bbl": "1000900031", "address": "2 OLD STREET", "bldgclass": "K1", "builtfar": "1.0",
         "residfar": "10.0", "commfar": "15.0", "facilfar": "15.0", "lotarea": "5000", "histdist": "South Street Seaport"},
        # city-owned
        {"bbl": "1000900032", "address": "3 CITY STREET", "builtfar": "0", "residfar": "10", "commfar": "15",
         "facilfar": "15", "lotarea": "9000", "ownertype": "C"},
        # 15 Park Row: a condo billing lot, never counted
        {"bbl": "1000907501", "address": "15 PARK ROW", "bldgclass": "RD", "builtfar": "2.0",
         "residfar": "10.0", "commfar": "15.0", "facilfar": "15.0", "lotarea": "12850"},
        # 113 Nassau: built past what zoning now allows
        {"bbl": "1000900017", "address": "113 NASSAU STREET", "bldgclass": "D7", "builtfar": "19.59",
         "residfar": "10.0", "commfar": "15.0", "facilfar": "15.0", "lotarea": "9317"},
    ]
    out = checks.soft_sites(lots, own_bbl="1000907502")
    assert out["level"] == "note"
    assert [s["address"] for s in out["lots"]] == ["1 EMPTY STREET"]
    assert out["lots"][0]["room_sqft"] == 72_500


def test_dob_counts_recent_active_and_spots_facade_work():
    rows = [
        {"issue_date": "20261029", "violation_type_code": "C", "violation_category": "V-DOB VIOLATION - ACTIVE",
         "description": "FAILURE TO MAINTAIN BUILDING ... DAMAGED AND CRACKED          CORNICE AT 2ND FL."},
        {"issue_date": "20260514", "violation_type_code": "C", "violation_category": "V*-DOB VIOLATION - DISMISSED",
         "description": "STOP ALL WORK"},
        {"issue_date": "19980301", "violation_type_code": "E", "violation_category": "V-DOB VIOLATION - ACTIVE",
         "description": "ELEVATOR"},
    ]
    out = checks.dob_check(rows, TODAY)
    assert out["open"] == 2 and out["open_recent"] == 1 and out["facade_recent"] == 1
    assert out["level"] == "watch"
    assert out["items"][0]["date"] == "2026-10-29"
    assert "  " not in out["items"][0]["text"]
    quiet = checks.dob_check([rows[2]], TODAY)
    assert quiet["level"] == "clear" and quiet["open"] == 1


def test_ecb_owed_and_hazardous():
    rows = [
        {"issue_date": "20261008", "severity": "CLASS - 1", "ecb_violation_status": "ACTIVE",
         "violation_description": "FAILURE TO MAINTAIN BLDG EXTERIOR FACADE", "balance_due": "5000"},
        {"issue_date": "20080722", "severity": "CLASS - 2", "ecb_violation_status": "ACTIVE",
         "violation_description": "HAIRLINE CRACKS", "balance_due": "0"},
    ]
    out = checks.ecb_check(rows, TODAY)
    assert out == {**out, "level": "watch", "open": 1, "owed": 5000, "hazardous_recent": 1}
    old = checks.ecb_check([rows[1]], TODAY)
    assert old["level"] == "clear" and old["open"] == 0


def test_facade_takes_latest_cycle_and_worst_building():
    rows = [
        {"bin": "1001228", "cycle": "9", "current_status": "SAFE", "filing_date": "2025-12-24T09:55:17.000"},
        {"bin": "1001228", "cycle": "8", "current_status": "SWARMP", "filing_date": "2021-07-30T00:00:00.000"},
        {"bin": "1079072", "cycle": "9", "current_status": "UNSAFE", "filing_date": "2024-08-23T00:00:00.000"},
    ]
    assert checks.facade_check(rows[:2], 32)["status"] == "SAFE"
    out = checks.facade_check(rows, 32)
    assert out["status"] == "UNSAFE" and out["level"] == "watch" and out["filed"] == "2024-08-23"
    assert checks.facade_check([], 5) == {"level": "clear", "status": None, "required": False}
    assert checks.facade_check([], 12)["level"] == "unknown"


def test_ll97_uses_the_law_coefficients():
    # A 100,000 sq ft apartment building using 1.5M kWh and 6M kBtu of gas a year.
    report = {"report_year": "2025", "property_id": "1", "property_gfa_calculated": "100000",
              "multifamily_housing_gross": "100000", "electricity_use_grid_purchase_1": "1500000",
              "natural_gas_use_kbtu": "6000000", "district_steam_use_kbtu": "Not Available"}
    out = checks.ll97_estimate([report], 100000)
    e24 = 1_500_000 * 0.000288962 + 6_000_000 * 0.00005311  # 433.4 + 318.7 = 752 t
    e30 = 1_500_000 * 0.000145 + 6_000_000 * 0.00005311     # 217.5 + 318.7 = 536 t
    assert out["emissions_2024"] == round(e24) and out["limit_2024"] == 675 and out["fine_2024"] == round((e24 - 675) * 268)
    assert out["emissions_2030"] == round(e30) and out["limit_2030"] == 407 and out["fine_2030"] == round((e30 - 407) * 268)
    assert out["level"] == "watch"


def test_ll97_skips_mixed_use_and_small_buildings():
    mixed = {"report_year": "2025", "property_id": "2", "property_gfa_calculated": "1014254",
             "multifamily_housing_gross": "410842", "electricity_use_grid_purchase_1": "1000"}
    assert checks.ll97_estimate([mixed], 1_000_000)["estimated"] is False
    assert checks.ll97_estimate([], 23_000) == {"level": "clear", "covered": False}
    assert checks.ll97_estimate([], 80_000)["level"] == "unknown"


def test_reports_latest_year_and_no_double_counting():
    # 155 West 11th Street: a 2023 report for a property that later merged, and a 2024 campus
    # parent with its children (copied from the city's data, trimmed).
    rows = [
        {"report_year": "2023", "property_id": "20662115", "parent_property_id": "Not Applicable: Standalone Property"},
        {"report_year": "2024", "property_id": "60087394", "parent_property_id": "60087394"},
        {"report_year": "2024", "property_id": "6311955", "parent_property_id": "60087394"},
        {"report_year": "2024", "property_id": "60088293", "parent_property_id": "60087394"},
    ]
    assert [r["property_id"] for r in checks.pick_reports(rows)] == ["60087394"]
    alone = [{"report_year": "2024", "property_id": "1", "parent_property_id": "Not Applicable: Standalone Property"},
             {"report_year": "2024", "property_id": "2", "parent_property_id": "Not Applicable: Standalone Property"}]
    assert len(checks.pick_reports(alone)) == 2


def test_id_lists():
    assert checks.bbl_tokens("1079072;1079073; 1089791") == ["1079072", "1079073", "1089791"]
    assert checks.bbl_tokens("1-00090-07503") == ["1000907503"]


def test_exemptions_keep_property_programs_and_latest_year():
    rows = [
        {"parid": "1000901201", "year": "2026", "exmp_code": "5116", "no_years": "20", "benftstart": "+2016",
         "curexmptxbl": "50000", "status": "A"},
        {"parid": "1000901201", "year": "2027", "exmp_code": "5116", "no_years": "20", "benftstart": "+2016",
         "curexmptxbl": "40000", "status": "A"},
        {"parid": "1000901202", "year": "2027", "exmp_code": "1920S", "no_years": "14", "benftstart": "+2015",
         "curexmptxbl": "3000", "status": "A"},
        {"parid": "1000901203", "year": "2027", "exmp_code": "5133", "no_years": "20", "benftstart": "+2026",
         "curexmptxbl": "100", "status": "A"},
    ]
    rows.append({"parid": "1000241134", "year": "2021", "exmp_code": "5110", "no_years": "10", "benftstart": "+2011",
                 "curexmptxbl": "0", "status": "A"})  # ended years ago: not on the latest roll
    out = checks.unit_exemptions(rows)
    assert "1000241134" not in out
    assert out["1000901201"] == [{"program": "421-a", "code": "5116", "fy": 2027, "start": 2016, "years": 20,
                                  "ends": 2036, "exempt_value": 40000}]
    assert out["1000901202"][0]["program"] == "J-51" and out["1000901202"][0]["ends"] == 2029
    assert out["1000901203"][0]["program"] == "485-x"
    assert checks.program("1010") is None  # veterans' exemptions are personal and never kept
