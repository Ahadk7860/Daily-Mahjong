-- An "AI assistants" channel: visitors who arrive from ChatGPT, Perplexity, Gemini, Claude,
-- Copilot and similar answer engines, by referrer or by the utm_source those engines add
-- (ChatGPT tags its links utm_source=chatgpt.com). Without it, Gemini visits counted as Google
-- search (gemini.google.com matches the Google rule) and the rest as "Other websites".
--
-- Same arguments and order as before; the AI rules sit ahead of the search-engine rules.

create or replace function app.channel_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['meta_ads', 'google_ads', 'instagram', 'facebook', 'tiktok', 'youtube', 'x', 'reddit',
               'linkedin', 'whatsapp', 'discord', 'email', 'qr', 'ai_assistant', 'google_search', 'other_search',
               'direct', 'referral', 'other']
$$;

create or replace function app.source_bucket(p_source text, p_medium text, p_referrer text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_source in ('meta', 'facebook_ads', 'fb_ads', 'meta_ads', 'instagram_ads', 'ig_ads')
      or (p_source in ('facebook', 'fb', 'instagram', 'ig')
          and p_medium in ('paid', 'cpc', 'ads', 'paid_social', 'paidsocial')) then 'meta_ads'
    when p_source in ('google', 'google_ads', 'adwords') and p_medium in ('cpc', 'paid', 'ads', 'ppc') then 'google_ads'
    when p_source in ('instagram', 'ig') then 'instagram'
    when p_source in ('facebook', 'fb') then 'facebook'
    when p_source in ('tiktok', 'tt') then 'tiktok'
    when p_source in ('youtube', 'yt') then 'youtube'
    when p_source in ('x', 'twitter') then 'x'
    when p_source = 'reddit' then 'reddit'
    when p_source = 'linkedin' then 'linkedin'
    when p_source = 'whatsapp' then 'whatsapp'
    when p_source = 'discord' then 'discord'
    when p_source in ('email', 'newsletter') or p_medium = 'email' then 'email'
    when p_source in ('qr', 'flyer', 'print') or p_medium in ('qr', 'print', 'offline') then 'qr'
    when p_source in ('chatgpt', 'chatgpt.com', 'openai', 'perplexity', 'perplexity.ai', 'gemini', 'claude',
                      'claude.ai', 'copilot', 'deepseek', 'grok', 'meta.ai', 'ai') then 'ai_assistant'
    when p_source is not null then 'other'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|bard\.google\.com|claude\.ai|copilot\.microsoft\.com|copilot\.cloud\.microsoft|meta\.ai|chat\.deepseek\.com|grok\.com|you\.com|poe\.com|chat\.mistral\.ai)(/|$)' then 'ai_assistant'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*google\.[a-z.]+(/|$)' then 'google_search'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|baidu\.com|ecosia\.org|search\.brave\.com|yandex\.[a-z.]+)(/|$)' then 'other_search'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*instagram\.com(/|$)' then 'instagram'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.com|fb\.me|messenger\.com)(/|$)' then 'facebook'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*tiktok\.com(/|$)' then 'tiktok'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)(/|$)' then 'youtube'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(x\.com|twitter\.com|t\.co)(/|$)' then 'x'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*reddit\.com(/|$)' then 'reddit'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(linkedin\.com|lnkd\.in)(/|$)' then 'linkedin'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(whatsapp\.com|wa\.me)(/|$)' then 'whatsapp'
    when p_referrer ~* '^https?://([a-z0-9-]+\.)*(discord\.com|discord\.gg)(/|$)' then 'discord'
    when p_referrer is null then 'direct'
    else 'referral'
  end
$$;

revoke all on function app.channel_keys() from anon, authenticated;

-- The stored channel is computed when a row is written: rewrite the rows the new rule changes.
update public.analytics_visitors set first_source = first_source
where channel is distinct from app.source_bucket(first_source, first_medium, first_referrer);
update public.analytics_sessions s set channel = v.channel
from public.analytics_visitors v
where s.visitor_id = v.visitor_id and s.channel in ('google_search', 'referral', 'other')
  and v.channel = 'ai_assistant' and v.first_seen >= s.started_at - interval '1 minute';
