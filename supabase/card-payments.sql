-- 카드 결제(포트원 V2 / NHN KCP 테스트)를 기존 주문 테이블에 붙입니다.
-- Supabase SQL Editor에서 이 파일 전체를 한 번에 실행하세요. 여러 번 실행해도 안전합니다.

do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'orders'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%무통장입금/계좌이체%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;

  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'orders'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%입금대기%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.orders add column if not exists payment_id text;
alter table public.orders add column if not exists paid_at timestamptz;

alter table public.orders add constraint orders_payment_method_check
  check (payment_method in ('무통장입금/계좌이체', '기관 후불/세금계산서', '신용카드'));

alter table public.orders add constraint orders_status_check
  check (status in ('입금대기', '결제대기', '결제완료', '제작/준비중', '배송중', '배송완료', '취소'));

create unique index if not exists orders_payment_id_key
  on public.orders (payment_id) where payment_id is not null;

create or replace function public.place_order(p_order jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_buyer_name text := nullif(left(trim(coalesce(p_order ->> 'buyer_name', '')), 50), '');
  v_buyer_phone text := nullif(left(trim(coalesce(p_order ->> 'buyer_phone', '')), 30), '');
  v_buyer_email text := nullif(left(trim(coalesce(p_order ->> 'buyer_email', '')), 120), '');
  v_delivery text := coalesce(nullif(trim(p_order ->> 'delivery_method'), ''), '택배');
  v_payment text := trim(coalesce(p_order ->> 'payment_method', ''));
  v_payment_id text := null;
  v_recipient_name text := nullif(left(trim(coalesce(p_order ->> 'recipient_name', '')), 50), '');
  v_recipient_phone text := nullif(left(trim(coalesce(p_order ->> 'recipient_phone', '')), 30), '');
  v_zipcode text := nullif(left(trim(coalesce(p_order ->> 'zipcode', '')), 10), '');
  v_address text := nullif(left(trim(coalesce(p_order ->> 'address', '')), 200), '');
  v_address_detail text := nullif(left(trim(coalesce(p_order ->> 'address_detail', '')), 200), '');
  v_items jsonb := p_order -> 'items';
  v_item jsonb;
  v_product public.products;
  v_qty integer;
  v_items_total integer := 0;
  v_shipping integer;
  v_order_id uuid;
  v_order_number text;
  v_seq integer;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if v_buyer_name is null or v_buyer_phone is null or v_buyer_email is null then
    raise exception '주문자 이름, 연락처, 이메일을 입력해 주세요.';
  end if;
  if v_buyer_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception '이메일 주소를 확인해 주세요.';
  end if;
  if v_delivery not in ('택배', '방문수령') then
    raise exception '배송 방법을 확인해 주세요.';
  end if;
  if v_payment not in ('무통장입금/계좌이체', '기관 후불/세금계산서', '신용카드') then
    raise exception '결제 수단을 확인해 주세요.';
  end if;
  if v_delivery = '택배'
     and (v_recipient_name is null or v_recipient_phone is null or v_address is null) then
    raise exception '받는 분, 연락처, 주소를 입력해 주세요.';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception '주문할 상품이 없습니다.';
  end if;
  if jsonb_array_length(v_items) > 50 then
    raise exception '한 번에 주문할 수 있는 상품 수를 넘었습니다.';
  end if;

  insert into public.order_counters as c (day, last_value)
  values (v_today, 1)
  on conflict (day) do update set last_value = c.last_value + 1
  returning last_value into v_seq;
  v_order_number := 'MB-' || to_char(v_today, 'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0');

  if v_payment = '신용카드' then
    v_payment_id := 'mb' || replace(gen_random_uuid()::text, '-', '');
  end if;

  insert into public.orders (
    order_number, user_id, buyer_name, buyer_phone, buyer_email, delivery_method,
    recipient_name, recipient_phone, zipcode, address, address_detail, delivery_memo,
    payment_method, depositor_name, billing_memo, status, payment_id
  ) values (
    v_order_number,
    auth.uid(),
    v_buyer_name,
    v_buyer_phone,
    v_buyer_email,
    v_delivery,
    case when v_delivery = '택배' then v_recipient_name end,
    case when v_delivery = '택배' then v_recipient_phone end,
    case when v_delivery = '택배' then v_zipcode end,
    case when v_delivery = '택배' then v_address end,
    case when v_delivery = '택배' then v_address_detail end,
    nullif(left(trim(coalesce(p_order ->> 'delivery_memo', '')), 300), ''),
    v_payment,
    nullif(left(trim(coalesce(p_order ->> 'depositor_name', '')), 50), ''),
    nullif(left(trim(coalesce(p_order ->> 'billing_memo', '')), 1000), ''),
    case when v_payment = '신용카드' then '결제대기' else '입금대기' end,
    v_payment_id
  )
  returning id into v_order_id;

  -- 이전에 결제창만 닫고 남은 카드 주문은 재고를 되돌리고 취소합니다.
  if v_payment = '신용카드' and auth.uid() is not null then
    update public.orders
    set status = '취소'
    where user_id = auth.uid()
      and status = '결제대기'
      and payment_method = '신용카드'
      and id <> v_order_id;
  end if;

  for v_item in select value from jsonb_array_elements(v_items)
  loop
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception '수량을 확인해 주세요.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 999 then
      raise exception '수량을 확인해 주세요.';
    end if;

    select * into v_product
    from public.products
    where id::text = (v_item ->> 'product_id')
      and is_visible = true
    for update;

    if not found then
      raise exception '판매하지 않는 상품이 포함되어 있습니다. 장바구니를 확인해 주세요.';
    end if;
    if v_product.stock < v_qty then
      raise exception '"%" 재고가 부족합니다. (남은 수량 %개)', v_product.name, v_product.stock;
    end if;

    update public.products set stock = stock - v_qty where id = v_product.id;

    insert into public.order_items (
      order_id, product_id, product_name, thumbnail_url, price, quantity, custom_memo
    ) values (
      v_order_id,
      v_product.id,
      v_product.name,
      v_product.thumbnail_url,
      v_product.price,
      v_qty,
      nullif(left(trim(coalesce(v_item ->> 'custom_memo', '')), 200), '')
    );

    v_items_total := v_items_total + v_product.price * v_qty;
  end loop;

  v_shipping := case
    when v_delivery = '방문수령' then 0
    when v_items_total >= 50000 then 0
    else 3000
  end;

  update public.orders
  set items_total = v_items_total,
      shipping_fee = v_shipping,
      total_amount = v_items_total + v_shipping
  where id = v_order_id;

  return jsonb_build_object(
    'id', v_order_id,
    'order_number', v_order_number,
    'items_total', v_items_total,
    'shipping_fee', v_shipping,
    'total_amount', v_items_total + v_shipping,
    'payment_method', v_payment,
    'delivery_method', v_delivery,
    'payment_id', v_payment_id,
    'status', case when v_payment = '신용카드' then '결제대기' else '입금대기' end
  );
end;
$$;

revoke all on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;
