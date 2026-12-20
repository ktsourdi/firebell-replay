import { createKitAttempt, diagnoseAppLogs } from "./sdk.ts";

// Synthetic responses only. No RPC, wallet or network access.
const first = createKitAttempt("attempt-1");
first.simulation({ value: { err: { InstructionError: [2n, { Custom: 6001n }] } } });
first.sendSkipped();

const second = createKitAttempt("attempt-2");
second.blockhash({ value: { lastValidBlockHeight: 312450n } });
second.rpcAccepted();
second.deadlineReached();
second.blockHeight(312451n, "finalized");
second.signatureStatus({ value: [null] }, true);

for (const [id, diagnosis] of diagnoseAppLogs([...first.snapshot(), ...second.snapshot()])) {
  console.log(`${id} · ${diagnosis.code}\n  ${diagnosis.detail}`);
}
