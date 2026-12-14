-- Add the Financial District (with the Seaport blocks) to the version 1 scope.
update settings
   set value = '["TriBeCa", "SoHo", "West Village", "Greenwich Village & NoHo", "Financial District"]'
 where key = 'neighborhoods';
