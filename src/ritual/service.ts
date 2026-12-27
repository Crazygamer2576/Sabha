import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { istDate, weekStart } from '../core/dates';
import { morningCutoff } from './morning-cutoff';

export type RitualKind = 'morning' | 'night';
export interface RitualRecord { kind: RitualKind; ist_day: string; recorded_at: string; /** Absent for legacy server QR receipts. Only verified server results may set biometric. */ method?: 'qr' | 'biometric'; }
export class RitualReceiptPendingError extends Error {
  constructor(){super('The server accepted the QR, but its synced receipt could not be reloaded. Do not scan again; use Check synced record / Retry safe sign-out.');}
}

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
// Invalid/example config never performs a request or impersonates a real sign-in.
export const configured = !!(url && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url)
  && key && key.startsWith('sb_publishable_') && !key.includes('YOUR_'));
export const client: SupabaseClient | null = configured ? createClient(url!, key!, {
  auth: { autoRefreshToken:true, persistSession:true, detectSessionInUrl:false },
}) : null;
let records: RitualRecord[] = [];
// Ephemeral UI state only: NEVER add a missed day to the receipt collection.
let missedMorningDay: string | null = null;
export const ritualToday = (kind: RitualKind) => records.find(r => r.kind === kind && r.ist_day === istDate());
export const missedMorningToday = () => missedMorningDay === istDate() && !ritualToday('morning');
export function markMissedMorning(day: string | null): void { missedMorningDay = day; }
/** Only records actually returned by the protected account service. */
export const ritualRecords = (): readonly RitualRecord[] => records;
export function clearRitualRecords(): void { records = []; missedMorningDay = null; }

/** Authenticated, read-only RPC. Missing/inconsistent/stale status never grants entry.
 * This RPC must exist on the server before a late-access release is activated. */
export async function verifiedMissedMorning(): Promise<string | null> {
  if (!client) throw new Error('Account service unavailable; cannot verify the morning cutoff.');
  const {data, error} = await client.rpc('sabha_morning_access_status');
  if (error) throw error;
  const status=data as Record<string, unknown> | null;
  if (!status || typeof status.server_time !== 'string' ||
      typeof status.ist_day !== 'string' || typeof status.cutoff !== 'string' ||
      typeof status.missed !== 'boolean' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(status.server_time))
    throw new Error('Morning cutoff could not be verified by the server.');
  const serverTime=new Date(status.server_time);
  const expected=morningCutoff(serverTime);
  if (Math.abs(Date.now()-serverTime.getTime()) > 5*60_000 ||
      expected.istDay !== istDate() || expected.istDay !== status.ist_day ||
      expected.cutoff !== status.cutoff || expected.missed !== status.missed)
    throw new Error('Morning cutoff status is stale or inconsistent; no access was granted.');
  return expected.missed ? expected.istDay : null;
}
export async function refreshRitualRecords(): Promise<void> {
  if (!client) return;
  const day=istDate();
  const { data, error } = await client.from('sabha_ritual_events')
    .select('kind, ist_day, recorded_at, method').gte('ist_day',weekStart(day)).lte('ist_day',day);
  if (error) throw error;
  const verified=(data ?? []) as RitualRecord[];
  // The server owns method: clients never infer biometric from local state.
  // Legacy test/QR rows without a method remain QR, never biometric.
  if(verified.some(row=>!row||!['morning','night'].includes(row.kind)||
      typeof row.ist_day!=='string'||typeof row.recorded_at!=='string'||
      !['qr','biometric',undefined].includes(row.method)||
      Number.isNaN(Date.parse(row.recorded_at))||istDate(new Date(row.recorded_at))!==row.ist_day))
    throw new Error('Server ritual receipts are invalid; no local punch was granted.');
  records=verified;
}
export async function recordRitual(kind: RitualKind): Promise<RitualRecord> {
  if (!client) throw new Error('Online account sync is not configured. Nothing has been recorded.');
  const { data, error } = await client.rpc('sabha_record_ritual', { p_kind: kind });
  if (error) throw error;
  if (!data || data.kind!==kind || typeof data.ist_day!=='string' ||
      typeof data.recorded_at!=='string' ||
      Number.isNaN(new Date(data.recorded_at).getTime()) ||
      istDate(new Date(data.recorded_at))!==data.ist_day)
    throw new Error('The server response did not verify the requested QR. Check the synced record before scanning again.');
  try {await refreshRitualRecords();}
  catch {throw new RitualReceiptPendingError();}
  if(!ritualToday(kind))throw new RitualReceiptPendingError();
  return data as RitualRecord;
}
export const istClock = (iso: string): string => new Date(iso).toLocaleTimeString('en-IN', {
  timeZone:'Asia/Kolkata', hour:'2-digit', minute:'2-digit', hour12:false,
});
