-- Corner buildings go by more than one address (105 Nassau St is also 25 Ann St). Keep every address
-- the city uses for a building's units and sales, so search and listing matching can use any of them.
alter table buildings add column addresses text[] not null default '{}';

-- One comparable form of an address: "140 West Street", "140 west st" and "140West" -> "140WESTST";
-- "East 12th Street" and "EAST 12 STREET" -> "EAST12ST".
create or replace function address_key(a text) returns text
language sql immutable parallel safe as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(upper(coalesce(a, '')), '(\d+)(ST|ND|RD|TH)\y', '\1', 'g'),
             '\ySTREET\y', 'ST', 'g'),
           '\yAVENUE\y', 'AVE', 'g'),
         '[^A-Z0-9]', '', 'g')
$$;
