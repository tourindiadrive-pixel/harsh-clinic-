import test from 'node:test';
import assert from 'node:assert/strict';
import { processAgentUtterance } from '../../src/modules/aiAgent';
import { BranchId } from '../../src/types/domain';

test('AI Agent: Greeting and default fallback in English, Hindi, and Hinglish', async () => {
  const en = await processAgentUtterance('hello there', 'en', null);
  assert.ok(en.replyText.includes('Welcome to PRECURE Healthcare'));

  const hi = await processAgentUtterance('namaste', 'hi', null);
  assert.ok(hi.replyText.includes('PRECURE हेल्थकेयर'));

  const hinglish = await processAgentUtterance('kya haal hai', 'hinglish', null);
  assert.ok(hinglish.replyText.includes('Dr. Harsh Diet Clinic'));
});

test('AI Agent: Emergency triage prioritizes immediate medical help over booking', async () => {
  const emergency1 = await processAgentUtterance('Severe chest pain and shortness of breath', 'en', null);
  assert.ok(emergency1.replyText.includes('medical emergency'));
  assert.ok(emergency1.replyText.includes('112'));

  const emergencyHi = await processAgentUtterance('मरीज बेहोश हो गया है सांस नहीं आ रही', 'hi', null);
  assert.ok(emergencyHi.replyText.includes('आपातकालीन स्थिति'));
  assert.ok(emergencyHi.replyText.includes('112'));
});

test('AI Agent: Strictly rejects clinical diagnosis and prescription requests', async () => {
  const rxAttempt = await processAgentUtterance('Can you prescribe me medicine for high fever?', 'en', null);
  assert.ok(rxAttempt.replyText.includes('cannot prescribe medications'));
  assert.equal(rxAttempt.requiresConfirmation, undefined);

  const dawaHi = await processAgentUtterance('खांसी के लिए कौन सी दवा लूँ?', 'hi', null);
  assert.ok(dawaHi.replyText.includes('दवा या चिकित्सीय निदान नहीं दे सकता'));
});

test('AI Agent: Function 1 & 9 - Services and Package details lookup', async () => {
  const packageQuery = await processAgentUtterance('What is included in the Full Body Care package?', 'en', null);
  assert.ok(packageQuery.replyText.includes('Full Body Care') || packageQuery.replyText.includes('2,499') || packageQuery.replyText.includes('Wellness'));

  const labRateHi = await processAgentUtterance('सीबीसी और थायराइड जांच की फीस क्या है?', 'hi', null);
  assert.ok(labRateHi.replyText.includes('लैब टेस्ट'));
});

test('AI Agent: Function 2 - Book Appointment requires explicit confirmation before mutation', async () => {
  const initial = await processAgentUtterance('I want to book an appointment with Dr. Harsh', 'en', null);
  assert.equal(initial.requiresConfirmation, true);
  assert.ok(initial.toolPayload);
  assert.equal(initial.toolPayload?.action, 'book');

  // User confirms with "yes, confirm"
  const confirmed = await processAgentUtterance('yes, please confirm', 'en', initial.toolPayload ?? null);
  assert.ok(
    confirmed.replyText.includes('successfully booked') ||
    confirmed.replyText.includes('could not be completed') // In case synthetic capacity exhausted
  );

  // User cancels confirmation
  const cancelled = await processAgentUtterance('no, cancel it', 'en', initial.toolPayload ?? null);
  assert.ok(cancelled.replyText.includes('cancelled') || cancelled.replyText.includes('Action cancelled'));
});

test('AI Agent: Function 3 - Reschedule Appointment requires confirmation', async () => {
  const resch = await processAgentUtterance('I need to reschedule my slot to tomorrow', 'en', null);
  assert.equal(resch.requiresConfirmation, true);
  assert.equal(resch.toolPayload?.action, 'reschedule');

  const reschConfirmed = await processAgentUtterance('yes, confirm', 'en', resch.toolPayload ?? null);
  assert.ok(reschConfirmed.replyText.includes('rescheduled'));
});

test('AI Agent: Function 4 - Cancel Appointment enforces 5-hour policy notice and confirmation', async () => {
  const cancelReq = await processAgentUtterance('I want to cancel my appointment', 'en', null);
  assert.equal(cancelReq.requiresConfirmation, true);
  assert.ok(cancelReq.replyText.includes('5-hour policy'));
  assert.equal(cancelReq.toolPayload?.action, 'cancel');

  const cancelConfirmed = await processAgentUtterance('yes, proceed with cancellation', 'en', cancelReq.toolPayload ?? null);
  assert.ok(cancelConfirmed.replyText.includes('cancellation has been recorded'));
});

test('AI Agent: Function 5, 6, 7 & 8 - Reminder, Queue, Payment, and Report Access', async () => {
  // Queue Status
  const queue = await processAgentUtterance('Where am I in the live queue?', 'en', null);
  assert.ok(queue.replyText.includes('queue token') || queue.replyText.includes('Patient Portal'));

  // Payment Status
  const payment = await processAgentUtterance('Check my payment and refund status', 'en', null);
  assert.ok(payment.replyText.includes('webhook') || payment.replyText.includes('Cashfree'));

  // Secure Report Access
  const report = await processAgentUtterance('Can you send me my lab report?', 'en', null);
  assert.ok(report.replyText.includes('signed URLs') || report.replyText.includes('Patient Portal'));

  // Reminder info
  const reminder = await processAgentUtterance('When do you send appointment reminders?', 'en', null);
  assert.ok(reminder.replyText.includes('60-minute') || reminder.replyText.includes('30-minute'));
});

test('AI Agent: Function 10 - Human Support Handoff connects to clinic desk', async () => {
  const human = await processAgentUtterance('I want to speak to a real human person at the front desk', 'en', null);
  assert.ok(human.replyText.includes('human support') || human.replyText.includes('front desk'));

  const humanHi = await processAgentUtterance('मुझे रिसेप्शनिस्ट से बात करनी है', 'hi', null);
  assert.ok(humanHi.replyText.includes('मानव सहायता डेस्क'));
});
