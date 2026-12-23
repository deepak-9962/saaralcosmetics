-- Add exclude_discounted_items flag to promo_codes so storewide/category
-- promos do not stack on top of combo packs or sale items (compare_price > price).

alter table public.promo_codes
  add column if not exists exclude_discounted_items boolean not null default false;

comment on column public.promo_codes.exclude_discounted_items is
  'When true, combo packs and products with compare_price > price are excluded from discount calculation.';
