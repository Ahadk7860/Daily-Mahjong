// Ask: chat with the analytics data from the team dashboard (dashboard.cloudmahjong.com).
//
// The page sends { token, question, history } here. This function:
//   1. checks the dashboard token, the hourly question limit and the monthly spend cap;
//   2. asks Claude, which may call three tools:
//        describe_data  the ask.* views and what each column means
//        run_query      one SELECT, run on a separate connection that logs in as the
//                       dashboard_ask role (read-only, ask.* views only, 5 s timeout, no emails)
//        show_chart     a line, bar or table the page draws in its own style
//   3. returns the answer, any tables and charts, the SQL that ran, and what it cost.
// Questions and their cost are logged in app.dashboard_ask_log; answers are not stored.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets, or `supabase secrets set`):
//   ANTHROPIC_API_KEY     required
//   ASK_MONTHLY_CAP_USD   optional, default 40
//   ASK_MODEL             optional, default claude-sonnet-5-5
// SUPABASE_DB_URL is provided by Supabase. Deploy with: supabase functions deploy dashboard-ask --no-verify-jwt
import Anthropic from 'npm:@anthropic-ai/sdk@^1';
import postgres from 'npm:postgres@^3.4';

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (name: string) => Deno.env.get(name) ?? '';
const MODEL = env('ASK_MODEL') || 'claude-sonnet-5-5';
const MONTHLY_CAP = Number(env('ASK_MONTHLY_CAP_USD') || '40');
const PER_HOUR = 30;
const MAX_ROUNDS = 6;
const MAX_ROWS = 500;
// US dollars per million tokens for claude-sonnet-5-5 (platform.claude.com pricing, Dec 2026).
const PRICE = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const dbUrl = env('SUPABASE_DB_URL');
const owner = postgres(dbUrl, { prepare: false, max: 2, idle_timeout: 20 });

// The read-only connection: same database, logged in as dashboard_ask with the password the
// migration generated (only the database owner can read it).
let reader: ReturnType<typeof postgres> | null = null;
async function readerSql() {
  if (reader) return reader;
  const [{ password }] = await owner`select password from app.ask_secret`;
  const u = new URL(dbUrl);
  const parts = decodeURIComponent(u.username).split('.');
  u.username = parts.length > 1 ? `dashboard_ask.${parts.slice(1).join('.')}` : 'dashboard_ask';
  u.password = encodeURIComponent(password);
  reader = postgres(u.toString(), { prepare: false, max: 2, idle_timeout: 20 });
  return reader;
}

const SYSTEM = `You answer questions about Cloud Mahjong's own usage data for the founding team, inside their analytics dashboard.
Cloud Mahjong is an online Hong Kong mahjong site with a free nightly tournament at 7 PM Hong Kong time, practice games against bots, and rooms with friends.

How to work:
- Call describe_data first if you have not seen the views in this conversation.
- Query with run_query. Write one PostgreSQL SELECT (or WITH ... SELECT) against the ask.* views. Prefer aggregates; at most ${MAX_ROWS} rows come back.
- Times are stored in UTC. The team thinks in Hong Kong time: use at time zone 'Asia/Hong_Kong' for days and hours.
- Leave staff out of player numbers (ask.accounts.staff); the sessions, players, events and visitors views already do.
- When a chart or table would help, call show_chart with the rows to draw. Use a line for change over time, bars for comparing groups, a table for lists of people or sessions.
- If a query fails, read the error and fix the query. If the data cannot answer the question, say so plainly and say what would need to be tracked.

How to answer:
- Lead with the answer in one or two plain sentences, with the number. Then any short context that matters (sample size, caveats such as "only 12 sessions").
- No headings, no bullet lists longer than five items, no SQL in the text (the page shows the queries separately).
- Name people by username. You never see emails, and must not guess them.`;

const TOOLS: Anthropic.Beta.Messages.BetaTool[] = [
  {
    name: 'describe_data',
    description: 'List the views you can query (schema ask), with every column, its type and what the view holds.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'run_query',
    description: `Run one read-only PostgreSQL SELECT against the ask.* views and get the rows back as JSON (at most ${MAX_ROWS}). 5 second limit.`,
    input_schema: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'One SELECT or WITH ... SELECT statement. No semicolons.' },
        purpose: { type: 'string', description: 'A few words on what this query finds, shown to the team.' },
      },
      required: ['sql', 'purpose'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_chart',
    description: 'Show the team a chart or table in the dashboard. Pass the rows to draw (from a query you ran).',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['line', 'bar', 'table'] },
        title: { type: 'string' },
        x: { type: 'string', description: 'Column for the x axis (line) or the labels (bar).' },
        y: { type: 'string', description: 'Numeric column to plot (line, bar).' },
        rows: { type: 'array', items: { type: 'object' }, description: 'At most 200 rows.' },
      },
      required: ['kind', 'title', 'rows'],
      additionalProperties: false,
    },
  },
];
// Cache the stable prefix (tools + system) across the rounds of a question and across questions.
const SYSTEM_BLOCKS: Anthropic.Beta.Messages.BetaTextBlockParam[] = [
  { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
];

type Chart = { kind: string; title: string; x?: string; y?: string; rows: unknown[] };
type Query = { sql: string; purpose: string; rows?: number; error?: string };

async function describeData() {
  const rows = await owner`
    select c.table_name, obj_description(format('ask.%I', c.table_name)::regclass, 'pg_class') as about,
      json_agg(json_build_object('column', c.column_name, 'type', c.data_type) order by c.ordinal_position) as columns
    from information_schema.columns c
    where c.table_schema = 'ask'
    group by c.table_name order by c.table_name`;
  return rows;
}

function cleanSql(sql: string): string {
  const s = String(sql ?? '').trim().replace(/;+\s*$/, '');
  if (!/^(select|with)\b/i.test(s)) throw new Error('Only a SELECT (or WITH ... SELECT) may run.');
  if (s.includes(';')) throw new Error('One statement only, with no semicolons.');
  if (s.length > 8000) throw new Error('Query too long.');
  return s;
}

async function runQuery(sql: string) {
  const db = await readerSql();
  const s = cleanSql(sql);
  return await db.begin('read only', async (tx) => {
    await tx`set local statement_timeout = '5s'`;
    const rows = await tx.unsafe(`select * from (${s}) as q limit ${MAX_ROWS + 1}`);
    return Array.from(rows);
  });
}

const cost = (u: Anthropic.Beta.Messages.BetaUsage) =>
  ((u.input_tokens ?? 0) * PRICE.input + (u.output_tokens ?? 0) * PRICE.output +
   (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite) / 1e6;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!env('ANTHROPIC_API_KEY')) return json({ error: 'not_configured' }, 503);

  let body: { token?: string; question?: string; history?: { q: string; a: string }[] };
  try { body = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const token = String(body.token ?? '');
  const question = String(body.question ?? '').trim().slice(0, 2000);
  if (!question) return json({ error: 'empty' }, 400);

  // The same check every dashboard read makes.
  try { await owner`select app.dashboard_check(${token})`; } catch { return json({ error: 'expired' }, 401); }
  const [{ hash }] = await owner`select encode(extensions.digest(${token}, 'sha256'), 'hex') as hash`;
  const [lim] = await owner`
    select count(*) filter (where token_hash = ${hash} and at > now() - interval '1 hour')::int as hour,
           coalesce(sum(cost_usd) filter (where at >= date_trunc('month', now())), 0)::float as month
    from app.dashboard_ask_log`;
  if (lim.hour >= PER_HOUR) return json({ error: 'rate', message: `Limit of ${PER_HOUR} questions an hour reached.` }, 429);
  if (lim.month >= MONTHLY_CAP) return json({ error: 'cap', message: `This month's Ask budget ($${MONTHLY_CAP}) is used up.` }, 429);

  const client = new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') });
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  for (const turn of (body.history ?? []).slice(-6)) {
    messages.push({ role: 'user', content: String(turn.q).slice(0, 2000) });
    messages.push({ role: 'assistant', content: String(turn.a).slice(0, 4000) || '(no answer)' });
  }
  messages.push({ role: 'user', content: question });

  const charts: Chart[] = [];
  const queries: Query[] = [];
  let spent = 0, inTok = 0, outTok = 0, answer = '', error: string | null = null;
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: SYSTEM_BLOCKS,
        tools: TOOLS,
        messages,
      });
      spent += cost(res.usage);
      inTok += (res.usage.input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0);
      outTok += res.usage.output_tokens ?? 0;
      if (res.stop_reason === 'refusal') { answer = 'I can\'t help with that question.'; break; }
      messages.push({ role: 'assistant', content: res.content });
      const calls = res.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use');
      answer = res.content.filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (res.stop_reason !== 'tool_use' || calls.length === 0) break;

      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        const input = (call.input ?? {}) as Record<string, unknown>;
        try {
          if (call.name === 'describe_data') {
            results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(await describeData()) });
          } else if (call.name === 'run_query') {
            const q: Query = { sql: String(input.sql ?? ''), purpose: String(input.purpose ?? '').slice(0, 200) };
            queries.push(q);
            try {
              const rows = await runQuery(q.sql);
              q.rows = Math.min(rows.length, MAX_ROWS);
              const text = JSON.stringify(rows.slice(0, MAX_ROWS)) + (rows.length > MAX_ROWS ? `\n(more than ${MAX_ROWS} rows; only the first ${MAX_ROWS} shown)` : '');
              results.push({ type: 'tool_result', tool_use_id: call.id, content: text.slice(0, 60000) });
            } catch (e) {
              q.error = String((e as Error).message ?? e).slice(0, 300);
              results.push({ type: 'tool_result', tool_use_id: call.id, content: `Query failed: ${q.error}`, is_error: true });
            }
          } else if (call.name === 'show_chart') {
            const rows = Array.isArray(input.rows) ? input.rows.slice(0, 200) : [];
            charts.push({ kind: String(input.kind), title: String(input.title ?? '').slice(0, 120),
              x: input.x ? String(input.x) : undefined, y: input.y ? String(input.y) : undefined, rows });
            results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Shown to the team.' });
          } else {
            results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Unknown tool.', is_error: true });
          }
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: `Tool failed: ${(e as Error).message}`, is_error: true });
        }
      }
      messages.push({ role: 'user', content: results });
      if (round === MAX_ROUNDS - 1) answer ||= 'That took too many steps. Try asking a narrower question.';
    }
  } catch (e) {
    error = e instanceof Anthropic.APIError ? `Claude API error ${e.status}` : String((e as Error).message ?? e);
  }

  await owner`
    insert into app.dashboard_ask_log (token_hash, question, input_tokens, output_tokens, cost_usd, error)
    values (${hash}, ${question.slice(0, 500)}, ${inTok}, ${outTok}, ${Math.round(spent * 10000) / 10000}, ${error})`;
  if (error) return json({ error: 'failed', message: error, cost_usd: spent }, 502);
  return json({ answer, charts, queries, cost_usd: spent, month_usd: lim.month + spent, cap_usd: MONTHLY_CAP });
});
