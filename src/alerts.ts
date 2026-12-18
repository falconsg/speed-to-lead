/** The two emails staff get: a new lead, and leads that have waited too long. */
import type { MailPayload } from './mail';
import { duration, oneLine } from './text';

/** Who gets them, and where the links lead. */
export interface AlertTo {
  from: string;
  to: string[];
  publicUrl: string;
}

export interface AlertLead {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
}

const who = (lead: AlertLead) => lead.name ?? lead.email ?? lead.phone ?? 'someone who gave no name';

export function newLeadMail(to: AlertTo, lead: AlertLead, message: string, again: boolean): MailPayload {
  const contact = [lead.email, lead.phone].filter(Boolean).join(', ') || 'no contact details found';
  return {
    from: to.from,
    to: to.to,
    subject: `${again ? 'Wrote again' : 'New lead'}: ${who(lead)}`,
    text: `${who(lead)} (${contact}) ${again ? 'wrote again' : 'wrote'}:

${message.length > 600 ? `${message.slice(0, 600)}...` : message}

Answer here, not by replying to this email:
${to.publicUrl}/inbox/${lead.id}`,
  };
}

export function reminderMail(to: AlertTo, leads: (AlertLead & { waited: number })[], targetMs: number): MailPayload {
  const shown = leads.slice(0, 20);
  const more = leads.length - shown.length;
  return {
    from: to.from,
    to: to.to,
    subject: leads.length === 1 ? `Still no reply: ${who(leads[0])}` : `Still no reply: ${leads.length} leads`,
    text: `No reply yet after the target of ${duration(targetMs)}:

${shown.map((lead) => `${oneLine(who(lead), 100)}, waiting ${duration(lead.waited)}\n${to.publicUrl}/inbox/${lead.id}`).join('\n\n')}${more ? `\n\nAnd ${more} more:\n${to.publicUrl}/inbox` : ''}

There is one reminder for each wait.`,
  };
}
