/**
 * A deliberately informational score built from *current* original-app keys,
 * separately saved device page counts, and server-confirmed QR timestamps.
 * Never hand its result to a native Windows lock: local entries/pages can be
 * changed or absent on another device, and the private cloud holds ciphertext.
 */
import { istDate, weekStart, shiftISO } from '../core/dates';
import { migrate, type StorageLike } from '../core/migrate';
import type { SuiteData } from '../core/types';
import type { RitualRecord } from '../ritual/service';
import { scoreWeek, type Score } from './sabha';

export interface ScorePreview {
  score: Score;
  receipts: number;
  issues: string[];
  deviceOnlyPages: boolean;
  enforceable: false;
}
export function scoreFromCurrentOriginals(
  originalStorage:StorageLike, suite:SuiteData, receipts:readonly RitualRecord[], at:string=istDate(),
  encryptedPagesEnabled=false,
):ScorePreview {
  const {data,report}=migrate(originalStorage);
  data.sabha=structuredClone(suite.sabha);
  // Never let an editable local suite timestamp or method impersonate an
  // account receipt. In this preview only server-fetched rows can add points.
  for(const day of Object.values(data.sabha.days)) {
    delete day.punchAt; delete day.windDownAt;
    delete day.punchMethod; delete day.nightMethod;
  }
  const first=weekStart(at),last=shiftISO(first,5);
  let confirmed=0;
  for(const event of receipts) {
    const instant=new Date(event.recorded_at);
    if(event.ist_day<first||event.ist_day>last||Number.isNaN(instant.getTime())||
      istDate(instant)!==event.ist_day || !['morning','night'].includes(event.kind) ||
      (event.method!==undefined && event.method!=='qr' && event.method!=='biometric'))continue;
    const day=data.sabha.days[event.ist_day]??={};
    if(event.kind==='morning'){
      day.punchAt=event.recorded_at;
      day.punchMethod=event.method??'qr'; // Existing server receipts predate the method field.
    } else {
      day.windDownAt=event.recorded_at;
      day.nightMethod=event.method??'qr';
    }
    confirmed++;
    if(!data.sabha.startedOn||event.ist_day<data.sabha.startedOn)data.sabha.startedOn=event.ist_day;
  }
  const missing=Object.entries(report.apps).filter(([,app])=>!app.found).map(([name])=>name);
  return {score:scoreWeek(data,at),receipts:confirmed,
    issues:[...report.issues,
      ...(missing.length ? [`Original-app data absent on this device (${missing.join(', ')}); the score may omit activity recorded elsewhere.`] : []),
      encryptedPagesEnabled ? 'Physical pages are self-reported; encrypted account sync does not prove reading happened.'
        : 'Physical pages are self-reported and currently saved only on this device.'],
    deviceOnlyPages:!encryptedPagesEnabled,enforceable:false};
}
