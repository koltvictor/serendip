"""Cross-checks between sources, rebuilt after every city refresh and listed on the Accuracy page.

Each check compares one public source with another, or a record with itself over time. Nothing is
changed automatically: a mismatch is either a record we're reading wrong (fix the code, re-run the
accuracy test) or a real oddity worth knowing about (a renovation flip, a penthouse).
"""

from __future__ import annotations

import logging

from .db import connect

log = logging.getLogger("serendip.audit")

CHECKS = {
    # A deed with a price in ACRIS and no city sale within 45 days: a sale our load missed.
    "deed_without_sale": """
        select 'deed_without_sale', 'unit', e.bbl, u.building_id,
               jsonb_build_object('date', e.happened_on, 'amount', e.amount)
        from unit_events e join units u on u.bbl = e.bbl
        where e.kind = 'deed' and e.amount >= 500000
          and e.happened_on >= date '2017-01-01' and e.happened_on < current_date - 120
          and not exists (select 1 from sales s where s.bbl = e.bbl and abs(s.sale_date - e.happened_on) <= 45)
    """,
    # The city's sale price and the deed's price disagree by more than 5%.
    "price_disagrees": """
        select 'price_disagrees', 'unit', s.bbl, u.building_id,
               jsonb_build_object('sale_id', s.id, 'date', s.sale_date, 'city_price', s.price, 'deed_amount', e.amount)
        from sales s
        join unit_events e on e.document_id = s.acris_document_id and e.bbl = s.bbl and e.kind = 'deed'
        join units u on u.bbl = s.bbl
        where e.amount > 0 and s.price > 0 and not s.excluded and abs(s.price - e.amount) / e.amount > 0.05
    """,
    # The same unit sold twice within 18 months at a price 25% apart: usually renovated in between.
    "quick_resale": """
        select 'quick_resale', 'unit', a.bbl, u.building_id,
               jsonb_build_object('first_date', a.sale_date, 'first_price', a.price,
                                  'second_date', b.sale_date, 'second_price', b.price,
                                  'change', round((b.price / a.price - 1)::numeric, 3))
        from sales a
        join sales b on b.bbl = a.bbl and b.sale_date > a.sale_date and b.sale_date <= a.sale_date + interval '18 months'
        join units u on u.bbl = a.bbl
        where not a.excluded and not b.excluded and a.price > 0 and abs(b.price / a.price - 1) >= 0.25
    """,
    # A unit with sales or a listing and no size, or one under 300 sq ft (a storage or maid's room record).
    "size_missing": """
        select 'size_missing', 'unit', u.bbl, u.building_id,
               jsonb_build_object('sqft', u.sqft)
        from units u
        where (u.sqft is null or u.sqft < 300)
          and (exists (select 1 from sales s where s.bbl = u.bbl and not s.excluded)
               or exists (select 1 from listings l where l.bbl = u.bbl))
    """,
    # A building whose counted sales in five years are more than twice apart per square foot.
    "building_spread": """
        select 'building_spread', 'building', x.building_id::text, x.building_id,
               jsonb_build_object('n', count(*), 'low_psf', round(min(x.psf)), 'high_psf', round(max(x.psf)))
        from (
          select u.building_id, s.price / u.sqft as psf
          from sales s join units u on u.bbl = s.bbl
          where not s.excluded and u.sqft > 0 and s.sale_date > current_date - interval '5 years'
        ) x
        group by x.building_id
        having count(*) >= 3 and max(x.psf) >= 2 * min(x.psf)
    """,
}


def run(database_url: str) -> dict:
    with connect(database_url) as conn:
        conn.execute("delete from data_issues")
        for sql in CHECKS.values():
            conn.execute(f"insert into data_issues (kind, subject_kind, subject_id, building_id, detail) {sql}")
        counts = {r["kind"]: r["n"] for r in conn.execute("select kind, count(*)::int as n from data_issues group by kind")}
        conn.commit()
    log.info("audit: %s", counts)
    return {"issues": counts}
