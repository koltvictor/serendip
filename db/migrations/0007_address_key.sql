-- address_key, second version: also reads DOF's truncated street types ("STREE", "STRET") and
-- one-letter directions ("W 11TH"), and keeps house-number ranges ("18-20"). Mirrors
-- address_key() in worker/serendip/city/parse.py.
create or replace function address_key(a text) returns text
language plpgsql immutable parallel safe as $$
declare
  k text := upper(coalesce(a, ''));
begin
  k := regexp_replace(k, '(\d+)(ST|ND|RD|TH)\y', '\1', 'g');
  k := regexp_replace(k, '[^A-Z0-9-]', ' ', 'g');
  k := regexp_replace(k, '\yW\y', 'WEST', 'g');
  k := regexp_replace(k, '\yE\y', 'EAST', 'g');
  k := regexp_replace(k, '\yN\y', 'NORTH', 'g');
  k := regexp_replace(k, '\yS\y', 'SOUTH', 'g');
  k := regexp_replace(k, '\y(STREET|STREE|STRE|STRET|STRT|STR|ST)\y', 'ST', 'g');
  k := regexp_replace(k, '\y(AVENUE|AVENU|AVEN|AVE|AV)\y', 'AVE', 'g');
  k := regexp_replace(k, '\y(PLACE|PL)\y', 'PL', 'g');
  k := regexp_replace(k, '\y(BOULEVARD|BLVD)\y', 'BLVD', 'g');
  return regexp_replace(k, '[^A-Z0-9-]', '', 'g');
end
$$;
