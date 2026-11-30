// The lead inbox's AI assist (docs/design/ai-assists-ops.md §6): a lead's summary for presales.
// The lead's name is withheld as `[name]` and contact details are removed by the gateway (A3).
import { definePrompt } from '@platform/ai';
import { z } from 'zod';

export interface LeadForAi {
  name: string | null;
  status: string;
  source: string;
  channels: readonly string[];
  serviceCode: string | null;
  city: string | null;
  qualification: {
    budgetBand: string;
    timeline: string;
    propertyType: string;
    services: readonly string[];
    brief: string;
  } | null;
  /** Oldest first. */
  timeline: readonly { kind: string; who: string; summary: string | null; at: Date }[];
}

const ACTIVITY_CHARS = 1_000;
const istTime = (at: Date) =>
  `${new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ')} IST`;

export const LEAD_SUMMARY_PROMPT = definePrompt({
  purpose: 'lead_summary',
  version: '2026-10-18.1',
  description: 'Lead inbox: a summary of a lead and a next step',
  effort: 'low',
  maxTokens: 2_000,
  defaultDailyQuota: 2_000,
  system: [
    'You summarise a sales lead of a home-improvement platform for its presales agents.',
    'Write plain English in short sentences. Say what the person is looking for, what they need from us to move forward, and one next step for the agent (for example a call, a qualification question, or booking a consultation or site visit).',
    'Do not state budgets, dates or promises that are not in the lead.',
  ].join('\n'),
  render: (lead: LeadForAi) => [
    {
      kind: 'text',
      label: 'lead',
      text: [
        `Status: ${lead.status}`,
        `First came through: ${lead.source}; channels: ${lead.channels.join(', ')}`,
        `Service: ${lead.serviceCode ?? 'not known'}; city: ${lead.city ?? 'not known'}`,
        lead.qualification
          ? `Qualification: budget ${lead.qualification.budgetBand}, timeline ${lead.qualification.timeline}, property ${lead.qualification.propertyType}, services ${lead.qualification.services.join(', ')}. Brief: ${lead.qualification.brief}`
          : 'Qualification: none yet',
      ].join('\n'),
    },
    {
      kind: 'text',
      label: 'timeline',
      text:
        lead.timeline
          .map(
            (a) =>
              `[${istTime(a.at)}] ${a.who}, ${a.kind}: ${(a.summary ?? '').slice(0, ACTIVITY_CHARS) || '(no words)'}`,
          )
          .join('\n') || '(empty)',
    },
  ],
  names: (lead) => (lead.name ? [lead.name, ...lead.name.split(/\s+/)] : []),
  output: z.object({
    summary: z.string().min(1).max(600),
    needs: z.array(z.string().min(1).max(200)).max(5),
    nextStep: z.string().min(1).max(300),
  }),
  mock: (lead) => ({
    summary: `A ${lead.status} lead from ${lead.source} about ${lead.serviceCode ?? 'an unknown service'}.`,
    needs: lead.qualification ? [] : ['A qualification: budget, timeline and scope.'],
    nextStep: lead.qualification ? 'Book a consultation.' : 'Call to qualify the lead.',
  }),
  sample: {
    name: 'Meera Krishnan',
    status: 'new',
    source: 'whatsapp',
    channels: ['whatsapp', 'web_form'],
    serviceCode: 'bathroom_refresh',
    city: 'Bengaluru',
    qualification: null,
    timeline: [
      {
        kind: 'inbound_message',
        who: 'customer',
        summary:
          'Hi, this is Meera Krishnan, need my bathroom redone, 2BHK in HSR. My number 9845012345, email meera.k@example.in',
        at: new Date('2026-10-17T05:30:00.000Z'),
      },
    ],
  },
});
