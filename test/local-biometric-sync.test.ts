import {beforeEach,describe,expect,it,vi} from 'vitest';
const f=vi.hoisted(()=>({
 platform:'android',
 getUser:vi.fn(),getSession:vi.fn(),capability:vi.fn(),availability:vi.fn(),save:vi.fn(),unlock:vi.fn(),forget:vi.fn(),
 forgetLocalKey:vi.fn(),sign:vi.fn(),enroll:vi.fn(),invoke:vi.fn(),rpc:vi.fn(),
}));
vi.mock('@capacitor/core',()=>({
 Capacitor:{getPlatform:()=>f.platform},
 registerPlugin:(name:string)=>name==='SabhaBiometricVault'
   ? {availability:f.availability,save:f.save,unlock:f.unlock,forget:f.forget}
   : {capability:f.capability,forgetLocalKey:f.forgetLocalKey,sign:f.sign,enroll:f.enroll},
}));
vi.mock('../src/ritual/service',()=>({
 client:{auth:{getUser:f.getUser,getSession:f.getSession},functions:{invoke:f.invoke},rpc:f.rpc},
 refreshRitualRecords:vi.fn(),ritualToday:vi.fn(),
}));
import {prepareBiometricSyncUnlock,saveBiometricSyncUnlock,unlockBiometricSync,revokeBiometric,biometricPunch} from '../src/native/biometrics';
const accountId='ce5caf1e-e541-41dd-817f-3b713a932114';
const passphrase='an example private passphrase';
beforeEach(()=>{
 vi.clearAllMocks();
 f.getUser.mockResolvedValue({data:{user:{id:accountId}},error:null});
 f.getSession.mockResolvedValue({data:{session:{user:{id:accountId}}},error:null});
 f.capability.mockResolvedValue({strong:true,enrolledKey:false});
 f.availability.mockResolvedValue({saved:true});
 f.save.mockResolvedValue(undefined);
 f.unlock.mockResolvedValue({passphrase});
 f.forgetLocalKey.mockResolvedValue(undefined);
 f.invoke.mockRejectedValue(new Error('Do not call the biometric server for local unlock'));
 f.rpc.mockRejectedValue(new Error('Do not request a ritual challenge for local unlock'));
});
describe('device-only private-sync biometric unlock',()=>{
 it('prepares one verified account for a prompt without redundant online checks',async()=>{
  const prepared=await prepareBiometricSyncUnlock();
  expect(prepared.accountId).toBe(accountId);
  expect(prepared.saved).toBe(true);
  expect(f.getUser).toHaveBeenCalledTimes(1);
  expect(await prepared.unlock()).toBe(passphrase);
  expect(f.getUser).toHaveBeenCalledTimes(1);
  expect(f.getSession).toHaveBeenCalledTimes(2);
  expect(f.unlock).toHaveBeenCalledWith({account:accountId});
  expect(f.invoke).not.toHaveBeenCalled();
  expect(f.rpc).not.toHaveBeenCalled();
 });
 it('rejects an account change before asking Android to decrypt',async()=>{
  const prepared=await prepareBiometricSyncUnlock();
  f.getSession.mockResolvedValueOnce({data:{session:{user:{id:'another-account'}}},error:null});
  await expect(prepared.unlock()).rejects.toThrow('Sign in again');
  expect(f.unlock).not.toHaveBeenCalled();
 });
 it('rejects a sign-out while the Android fingerprint prompt is open',async()=>{
  const prepared=await prepareBiometricSyncUnlock();
  f.getSession.mockResolvedValueOnce({data:{session:{user:{id:accountId}}},error:null})
    .mockResolvedValueOnce({data:{session:null},error:null});
  await expect(prepared.unlock()).rejects.toThrow('Sign in again');
  expect(f.unlock).toHaveBeenCalledTimes(1);
 });
 it('a missing native availability check leaves the manual passphrase usable',async()=>{
  f.availability.mockRejectedValueOnce(new Error('plugin unavailable'));
  const prepared=await prepareBiometricSyncUnlock();
  expect(prepared.saved).toBe(false);
 });
 it('saves and opens only this account’s vault, never a punch/server challenge',async()=>{
  await saveBiometricSyncUnlock(passphrase);
  expect(f.save).toHaveBeenCalledWith({account:accountId,passphrase});
  expect(await unlockBiometricSync()).toBe(passphrase);
  expect(f.availability).toHaveBeenCalledWith({account:accountId});
  expect(f.unlock).toHaveBeenCalledWith({account:accountId});
  expect(f.rpc).not.toHaveBeenCalled();
  expect(f.invoke).not.toHaveBeenCalled();
  expect(f.sign).not.toHaveBeenCalled();
 });
 it('requires online account identity and strong biometrics, with passphrase fallback',async()=>{
  f.getUser.mockResolvedValueOnce({data:{user:null},error:null});
  await expect(saveBiometricSyncUnlock(passphrase)).rejects.toThrow('Sign in again');
  f.capability.mockResolvedValueOnce({strong:false,enrolledKey:false});
  await expect(unlockBiometricSync()).rejects.toThrow('Use your private sync passphrase');
  expect(f.unlock).not.toHaveBeenCalled();
  expect(f.save).not.toHaveBeenCalled();
 });
 it('does not open the vault without a saved account-bound passphrase',async()=>{
  f.availability.mockResolvedValueOnce({saved:false});
  await expect(unlockBiometricSync()).rejects.toThrow('No saved biometric private-sync unlock');
  expect(f.unlock).not.toHaveBeenCalled();
 });
 it('rejects malformed vault result and never silently accepts a shorter passphrase',async()=>{
  f.unlock.mockResolvedValueOnce({passphrase:'short'});
  await expect(unlockBiometricSync()).rejects.toThrow('Private-sync unlock failed');
 });
 it('keeps ritual scoring strictly server-verified and independent of local sync unlock',async()=>{
  f.invoke.mockResolvedValueOnce({data:{key_id:null},error:null});
  await expect(biometricPunch('morning')).rejects.toThrow('server-verified strong biometric key');
  expect(f.unlock).not.toHaveBeenCalled();
  expect(f.save).not.toHaveBeenCalled();
  expect(f.rpc).not.toHaveBeenCalled();
 });
 it('revoking the separate ritual proof never deletes the local sync vault',async()=>{
  f.invoke.mockResolvedValueOnce({data:{key_id:null},error:null});
  await revokeBiometric();
  expect(f.forgetLocalKey).toHaveBeenCalledWith({account:accountId});
  expect(f.forget).not.toHaveBeenCalled();
 });
});
