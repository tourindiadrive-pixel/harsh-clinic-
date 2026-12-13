import assert from 'node:assert/strict';
import test from 'node:test';
import { mcpToolGateway } from '../../src/modules/mcpGateway';
import { BranchId, UserRole } from '../../src/types/domain';

test('MCP tool gateway enforces RBAC, required confirmation tokens, and rejects unauthorized tools', async () => {
  const patientContext = {
    accountId: 'acc-pat-01',
    actorRole: UserRole.PATIENT,
    branchScope: BranchId.VAISHALI_NAGAR,
    correlationId: 'mcp-test-01',
  };

  // 1. Patient unauthorized to send reminders
  const unauthReminder = await mcpToolGateway.executeTool({
    toolName: 'send_reminder',
    arguments: { appointment_id: 'apt-01', channel: 'WHATSAPP', purpose: '60M_REMINDER' },
    context: patientContext,
  });
  assert.equal(unauthReminder.ok, false);
  if (!unauthReminder.ok) {
    assert.equal(unauthReminder.error.code, 'UNAUTHORIZED');
  }

  // 2. Booking without confirmation token blocked
  const missingToken = await mcpToolGateway.executeTool({
    toolName: 'book_appointment',
    arguments: { hold_id: 'hold-01', patient_id: 'pat-01' },
    context: patientContext,
  });
  assert.equal(missingToken.ok, false);
  if (!missingToken.ok) {
    assert.equal(missingToken.error.code, 'VALIDATION_ERROR');
  }

  // 3. Unknown tool blocked
  const unknownTool = await mcpToolGateway.executeTool({
    toolName: 'drop_database',
    arguments: {},
    context: patientContext,
  });
  assert.equal(unknownTool.ok, false);
  if (!unknownTool.ok) {
    assert.equal(unknownTool.error.code, 'VALIDATION_ERROR');
  }
});
