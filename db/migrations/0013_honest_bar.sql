-- December 2026: the cheap bar comes from how often past estimates of the same kind of unit were too high,
-- instead of a multiple of the typical miss (1.5 times let about 1 in 8 fairly priced listings through).
delete from settings where key = 'list_a_error_multiple';
insert into settings (key, value, note) values
  ('list_a_alarm_rate', '0.05',
   'A listing counts as cheap only if past estimates for units like it were that far too high this rarely (0.05 is 1 in 20)')
on conflict (key) do nothing;
