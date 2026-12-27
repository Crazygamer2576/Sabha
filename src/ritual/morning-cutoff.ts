import {istDate, weekdayIndex} from '../core/dates';

/** Server-clock policy, IST: weekdays close at 07:30:00, weekends at 08:30:00.
 * This is a missed morning, NOT a QR receipt or a day/night sign-out. */
export function morningCutoff(at:Date):{istDay:string;cutoff:'07:30'|'08:30';missed:boolean} {
  if(Number.isNaN(at.getTime()))throw new Error('Invalid server time');
  const istDay=istDate(at);
  const weekend=[0,6].includes(weekdayIndex(istDay));
  const cutoff=weekend?'08:30':'07:30';
  const ist=new Date(at.getTime()+330*60_000);
  const minutes=ist.getUTCHours()*60+ist.getUTCMinutes();
  return {istDay,cutoff,missed:minutes>=(weekend?510:450)};
}
