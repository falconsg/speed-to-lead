/**
 * A stand-in for the Claude API. It answers the real request with the real response
 * shape, but the sorting and the drafts are a few fixed rules, so this shows how leads
 * move and not how well Claude writes.
 */
import type { Fetcher } from '../src/http';

interface Form {
  name: string | null;
  phone: string | null;
  service: string | null;
  urgency: string;
  summary: string;
  questions: { question: string; answered_by_facts: boolean }[];
  probably_spam: boolean;
  reply: string;
}
type Rule = Omit<Form, 'name' | 'phone' | 'reply'> & { reply: (name: string, said: string) => string };

const SIGNED = '\n\nExample Heating & Air';
const RULES: [RegExp, Rule][] = [
  [/google ranking|seo|first page/i, { service: null, urgency: 'normal', summary: 'Sells search engine marketing', questions: [], probably_spam: true, reply: () => '' }],
  [/heating (stopped|is out)|no heat|furnace (stopped|is out|won't)/i, {
    service: 'Furnace repair',
    urgency: 'emergency',
    summary: 'The heating stopped last night and they need help',
    questions: [{ question: 'Can someone come today?', answered_by_facts: false }],
    probably_spam: false,
    reply: (name) =>
      `Hi ${name},\n\nThanks for writing, and sorry to hear your heating is out. A repair visit costs $89, and that comes off the bill if we do the repair.\n\nSomeone from our office will get back to you about a time. Could you send us your address, and tell us whether the furnace makes any sound when you turn it up? If you smell gas, leave the house and call the emergency services first.${SIGNED}`,
  }],
  [/financing/i, {
    service: 'New furnace',
    urgency: 'normal',
    summary: 'Wants a quote for a new furnace in an older house',
    questions: [
      { question: 'What does a quote cost?', answered_by_facts: true },
      { question: 'Do you offer financing?', answered_by_facts: false },
    ],
    probably_spam: false,
    reply: (name) =>
      `Hi ${name},\n\nThanks for asking us about a new furnace. Quotes for a new system are free and need a visit to the home.\n\nI have passed on your question about financing, and someone will get back to you on that. Could you send us your address and tell us how old the current furnace is?${SIGNED}`,
  }],
  [/new (furnace|system|boiler)|replace|quote/i, {
    service: 'New heating system',
    urgency: 'normal',
    summary: 'Asks what a new heating system costs',
    questions: [{ question: 'What does a new one cost?', answered_by_facts: false }],
    probably_spam: false,
    reply: (name) =>
      `Hi ${name},\n\nThanks for asking us. What a new system costs depends on the home, so we come and look first. That quote is free.\n\nCould you send us your address and tell us what you have now?${SIGNED}`,
  }],
  [/check|tune|service/i, {
    service: 'Yearly furnace check',
    urgency: 'normal',
    summary: 'Wants a yearly furnace check',
    questions: [{ question: 'How much is a furnace check?', answered_by_facts: true }],
    probably_spam: false,
    reply: (name, said) =>
      `Hi ${name},\n\nThanks for your message. A yearly furnace check costs $129${/oak park/i.test(said) ? ', and we do work in Oak Park' : ''}.\n\nCould you send us your address and a phone number? Then we can find a time with you.${SIGNED}`,
  }],
];

export class FakeClaude {
  /** Every request that arrived, as sent. */
  readonly requests: { model: string; system: string; messages: { content: string }[]; tools?: unknown }[] = [];
  /** How to treat the next request. */
  next: 'refuses' | 'cut_off' | Partial<Form> | null = null;
  /** Every request fails until this is false again. */
  down = false;
  /** Hold every answer back until this is done. */
  hold: Promise<void> | null = null;

  readonly fetch: Fetcher = async (input, init = {}) => {
    if (input !== 'https://api.anthropic.com/v1/messages') throw new Error(`Unexpected request in the demo: ${input}`);
    const headers = new Headers(init.headers);
    if ((!headers.get('x-api-key') && !headers.get('authorization')) || !headers.get('anthropic-version')) return this.error(401, 'authentication_error', 'invalid API key');
    const request = JSON.parse(String(init.body));
    this.requests.push(request);
    await this.hold;
    if (this.down) return this.error(529, 'overloaded_error', 'Overloaded');
    const behavior = this.next;
    this.next = null;

    const { name: given, conversation } = JSON.parse(request.messages[0].content) as { name: string | null; conversation: { from: string; text: string }[] };
    const said = conversation.filter((line) => line.from === 'lead').map((line) => line.text).join('\n');
    const rule: Rule = RULES.find(([pattern]) => pattern.test(said))?.[1] ?? {
      service: null,
      urgency: 'normal',
      summary: said.replace(/\s+/g, ' ').slice(0, 100),
      questions: [],
      probably_spam: false,
      reply: (name) => `Hi ${name},\n\nThanks for your message. Could you tell us a little more about what you need, and send us your address?${SIGNED}`,
    };
    const name = given ?? /(?:^name: *|this is |i'm |my name is )([A-Z][a-z]+(?: [A-Z][a-z]+)?)/im.exec(said)?.[1] ?? /\n([A-Z][a-z]+(?: [A-Z][a-z]+)?)\s*$/.exec(said)?.[1] ?? null;
    const form: Form = {
      ...rule,
      name,
      phone: /\(?\d{3}\)?[ -]\d{3}[ -]\d{4}|\b\d{3}-\d{4}\b/.exec(said)?.[0] ?? null,
      reply: rule.reply(name?.split(' ')[0] ?? 'there', said),
      ...(typeof behavior === 'object' ? behavior : {}),
    };
    const text = JSON.stringify(form);
    return Response.json({
      id: `msg_demo_${this.requests.length}`,
      type: 'message',
      role: 'assistant',
      model: request.model,
      content: behavior === 'refuses' ? [] : [{ type: 'text', text: behavior === 'cut_off' ? text.slice(0, 40) : text }],
      stop_reason: behavior === 'refuses' ? 'refusal' : behavior === 'cut_off' ? 'max_tokens' : 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 900, output_tokens: 250 },
    });
  };

  private error(status: number, type: string, message: string): Response {
    return Response.json({ type: 'error', error: { type, message }, request_id: 'req_demo' }, { status });
  }
}
