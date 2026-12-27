'use strict';
// The counsellor brief: a local reader over one student's timeline.
//
// No network call, no model weights, no service. It is deterministic rules over
// the interaction rows the office already holds, so the "no student data leaves
// the office" constraint stays literal: the code runs inside the same process
// that serves the page, on the same box.
//
// Every sentence carries the interaction ids it was built from, and the drawer
// shows that trail when a line is clicked.

const ENGINE = 'rules-v1';

const STAGE_ORDER = ['new', 'contacted', 'counselled', 'application', 'offer', 'enrolled', 'lost'];
const STAGE_LABEL = {
  new: 'New', contacted: 'Contacted', counselled: 'Counselled', application: 'Application',
  offer: 'Offer', enrolled: 'Enrolled', lost: 'Lost',
};

// What a prospect usually asks before they move: used to name the topic a
// message was about, and to spot a question that was never answered.
const TOPICS = [
  { key: 'fees', label: 'fees or scholarship', words: ['fee', 'fees', 'cost', 'price', 'scholarship', 'scholarships', 'emi'] },
  { key: 'hostel', label: 'hostel or accommodation', words: ['hostel', 'accommodation', 'room', 'pg'] },
  { key: 'documents', label: 'documents', words: ['marksheet', 'transcript', 'document', 'documents', 'certificate', 'aadhaar'] },
  { key: 'deadline', label: 'the deadline or intake', words: ['deadline', 'last date', 'intake', 'apply by', 'closing'] },
  { key: 'eligibility', label: 'eligibility', words: ['eligibility', 'eligible', 'criteria', 'cutoff'] },
];

const DAY_MS = 24 * 60 * 60 * 1000;

// Contacts are masked everywhere else in the product; a brief built from event
// text must not be the place they leak out.
function redact(text) {
  return String(text == null ? '' : text)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email masked]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, '[number masked]');
}

function ts(iso) {
  const t = Date.parse(String(iso || '').replace(' ', 'T'));
  return Number.isNaN(t) ? null : t;
}

function dayOf(iso) {
  const raw = String(iso || '');
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : raw.slice(0, 10);
}

function daysBetween(iso, nowMs) {
  const t = ts(iso);
  if (t == null) return null;
  return Math.max(0, Math.floor((nowMs - t) / DAY_MS));
}

function topicOf(text) {
  const body = String(text || '').toLowerCase();
  if (!body) return null;
  for (const topic of TOPICS) {
    if (topic.words.some((w) => body.includes(w))) return topic;
  }
  return null;
}

function unique(list) {
  return [...new Set(list.filter((v) => v != null))];
}

function sortDesc(interactions) {
  return [...interactions].sort((a, b) => {
    const ta = ts(a.occurred_at) || 0;
    const tb = ts(b.occurred_at) || 0;
    return tb - ta || (b.id || 0) - (a.id || 0);
  });
}

function nextStageOf(stage) {
  const i = STAGE_ORDER.indexOf(stage);
  if (i < 0 || stage === 'lost' || stage === 'enrolled') return null;
  return STAGE_ORDER[i + 1] || null;
}

// buildBrief(student, interactions, now) -> {engine, basis, lines, next_best_action, trail}
function buildBrief({ student, interactions = [], now = Date.now() } = {}) {
  const nowMs = typeof now === 'number' ? now : (ts(now) || Date.now());
  const ev = sortDesc(interactions);
  const stage = String((student && student.stage) || 'new');
  const stageLabel = STAGE_LABEL[stage] || stage;
  const channels = unique(ev.map((i) => i.channel));
  const last = ev[0] || null;
  const first = ev[ev.length - 1] || null;
  const sinceLast = last ? daysBetween(last.occurred_at, nowMs) : null;

  const lines = [];

  // 1. Where they are in the funnel.
  const nextStage = nextStageOf(stage);
  if (!last) {
    lines.push({
      key: 'funnel',
      text: `Pipeline: ${stageLabel}. No contact events on the timeline yet, so there is nothing to read the stage against.`,
      cites: [],
    });
  } else {
    const funnel = stage === 'lost'
      ? `Pipeline: Lost, closed after ${ev.length} events since ${dayOf(first.occurred_at)}.`
      : `Pipeline: ${stageLabel}${nextStage ? `, next step ${STAGE_LABEL[nextStage]}` : ''}. ${ev.length} events across ${channels.length} channels since ${dayOf(first.occurred_at)}.`;
    lines.push({ key: 'funnel', text: funnel, cites: unique([last.id, first.id]) });
  }

  // 2. What they last did, and when.
  if (last) {
    const ago = sinceLast === 0 ? 'today' : `${sinceLast} day${sinceLast === 1 ? '' : 's'} ago`;
    lines.push({
      key: 'last',
      text: `Last touch: ${last.channel} ${last.direction} on ${dayOf(last.occurred_at)} (${ago}) — ${redact(last.summary || '').replace(/\.$/, '')}.`,
      cites: [last.id],
    });
  } else {
    lines.push({ key: 'last', text: 'Last touch: nothing logged yet.', cites: [] });
  }

  // 3. What is stuck. First rule that matches wins, so the line is stable.
  const lastInbound = ev.find((i) => i.direction === 'inbound') || null;
  const inboundAfterLastOutbound = (() => {
    const lastOut = ev.find((i) => i.direction === 'outbound');
    if (!lastInbound) return null;
    if (!lastOut) return lastInbound;
    return (ts(lastInbound.occurred_at) || 0) > (ts(lastOut.occurred_at) || 0) ? lastInbound : null;
  })();
  const unansweredTopic = inboundAfterLastOutbound
    ? topicOf(`${inboundAfterLastOutbound.body || ''} ${inboundAfterLastOutbound.summary || ''}`)
    : null;

  let stuck;
  if (inboundAfterLastOutbound && unansweredTopic) {
    stuck = {
      key: 'unanswered_question',
      text: `Stuck on a question: their ${inboundAfterLastOutbound.channel} of ${dayOf(inboundAfterLastOutbound.occurred_at)} asked about ${unansweredTopic.label}, and nothing has gone out since.`,
      cites: [inboundAfterLastOutbound.id],
    };
  } else if (inboundAfterLastOutbound) {
    stuck = {
      key: 'unanswered_message',
      text: `Stuck on a reply: the last thing on the timeline is their ${inboundAfterLastOutbound.channel} of ${dayOf(inboundAfterLastOutbound.occurred_at)}, and no outbound contact has followed it.`,
      cites: [inboundAfterLastOutbound.id],
    };
  } else if (last && sinceLast != null && sinceLast >= 7) {
    stuck = {
      key: 'quiet',
      text: `Stuck on silence: nothing logged for ${sinceLast} days, since the ${last.channel} of ${dayOf(last.occurred_at)}.`,
      cites: [last.id],
    };
  } else if (last && (stage === 'application' || stage === 'offer') && sinceLast != null && sinceLast >= 4) {
    stuck = {
      key: 'stalled_stage',
      text: `Stuck in ${stageLabel}: no activity for ${sinceLast} days while the file sits at ${stageLabel}.`,
      cites: [last.id],
    };
  } else if (last && lastInbound && last.direction === 'outbound') {
    stuck = {
      key: 'no_reply_yet',
      text: `Stuck on a reply: the last outbound ${last.channel} went on ${dayOf(last.occurred_at)} and their last answer was ${dayOf(lastInbound.occurred_at)}.`,
      cites: unique([last.id, lastInbound.id]),
    };
  } else if (last) {
    stuck = {
      key: 'clear',
      text: `Nothing stuck: the last touch was ${sinceLast === 0 ? 'today' : `${sinceLast} day${sinceLast === 1 ? '' : 's'} ago`} and the stage matches what the timeline shows.`,
      cites: [last.id],
    };
  } else {
    stuck = { key: 'clear', text: 'Nothing stuck: no events to read.', cites: [] };
  }
  lines.push(stuck);

  // Next best action: one move, with the reason in the counsellor's words.
  const replyChannel = (inboundAfterLastOutbound && inboundAfterLastOutbound.channel) || (last && last.channel) || 'whatsapp';
  const firstName = String((student && student.full_name) || 'there').split(' ')[0];
  const programmeName = (student && student.programme) || 'the programme you asked about';
  let nba;
  if (inboundAfterLastOutbound && unansweredTopic) {
    nba = {
      action: `Reply on ${replyChannel} today and answer the ${unansweredTopic.label} question in writing.`,
      why: `their ${inboundAfterLastOutbound.channel} of ${dayOf(inboundAfterLastOutbound.occurred_at)} raised ${unansweredTopic.label} and no outbound contact is logged after it.`,
      cites: [inboundAfterLastOutbound.id],
      draft: `Hi ${firstName}, thank you for your ${inboundAfterLastOutbound.channel} about ${unansweredTopic.label}. I have the details in front of me. Would a short call today or tomorrow work, or shall I send everything here in writing?`,
    };
  } else if (inboundAfterLastOutbound) {
    nba = {
      action: `Reply on ${replyChannel} today and log what you send.`,
      why: `their ${inboundAfterLastOutbound.channel} of ${dayOf(inboundAfterLastOutbound.occurred_at)} is the last event on the timeline and nothing has gone out since.`,
      cites: [inboundAfterLastOutbound.id],
      draft: `Hi ${firstName}, your ${inboundAfterLastOutbound.channel} came in on ${dayOf(inboundAfterLastOutbound.occurred_at)} and I did not want to leave it sitting. What is the best time for a quick call today or tomorrow?`,
    };
  } else if (stage === 'new' && !ev.some((i) => i.direction === 'outbound')) {
    nba = {
      action: 'Call the lead today and log the call.',
      why: `no outbound contact is logged since they came in on ${first ? dayOf(first.occurred_at) : 'record'}, so the lead has never been worked.`,
      cites: first ? [first.id] : [],
      draft: `Hi ${firstName}, this is the admissions office at TAWG Edu about ${programmeName}. Is now a good time for two minutes, or shall I call you at a better time today?`,
    };
  } else if (stage === 'application') {
    const docEvent = ev.find((i) => topicOf(`${i.body || ''} ${i.summary || ''}`)?.key === 'documents') || null;
    nba = {
      action: 'Chase the pending documents and book the next call while you are on the phone.',
      why: docEvent
        ? `the file moved to Application and the last document event is their ${docEvent.channel} of ${dayOf(docEvent.occurred_at)}.`
        : `the file moved to Application and no document event is on the timeline yet.`,
      cites: unique([last.id, docEvent && docEvent.id]),
      draft: `Hi ${firstName}, your application for ${programmeName} is in. The next step is your marksheet and ID proof; send them here and I will book your interview slot the same day.`,
    };
  } else if (stage === 'offer') {
    nba = {
      action: 'Call to confirm the decision on the offer, then set the stage from the outcome.',
      why: `the file is at Offer and the last logged contact was the ${last.channel} of ${dayOf(last.occurred_at)}.`,
      cites: [last.id],
      draft: `Hi ${firstName}, your offer for ${programmeName} is with you. Do you have any questions on the fee or the dates before you decide? I am happy to go through it on a call today.`,
    };
  } else if (stage === 'enrolled') {
    nba = {
      action: 'Hand over to onboarding and log the handover on the timeline.',
      why: `the file is at Enrolled and the last contact was the ${last.channel} of ${dayOf(last.occurred_at)}.`,
      cites: [last.id],
      draft: `Hi ${firstName}, welcome aboard. I am handing you to onboarding today and they will call you about the start dates. Anything you need from me before that?`,
    };
  } else if (sinceLast != null && sinceLast >= 7) {
    nba = {
      action: `Re-open with a ${replyChannel} check-in and ask one specific question.`,
      why: `nothing has been logged for ${sinceLast} days, so the last ${last.channel} of ${dayOf(last.occurred_at)} is all they have heard.`,
      cites: [last.id],
      draft: `Hi ${firstName}, we last spoke about ${programmeName} a few weeks ago. Is the plan still on for the next intake, or has something changed? Happy to help either way.`,
    };
  } else if (last && last.direction === 'outbound') {
    nba = {
      action: `Follow up on the ${last.channel} you sent on ${dayOf(last.occurred_at)} if there is no answer by tomorrow.`,
      why: `the last outbound contact is unanswered on the timeline.`,
      cites: [last.id],
      draft: `Hi ${firstName}, just checking you saw my ${last.channel} of ${dayOf(last.occurred_at)}. Is there anything you need from me to move ahead?`,
    };
  } else {
    nba = {
      action: 'Keep the next call booked and log the outcome on the timeline.',
      why: `the timeline is current and the file sits at ${stageLabel}.`,
      cites: last ? [last.id] : [],
      draft: `Hi ${firstName}, checking in on your ${programmeName} application. Is there anything you need from me this week?`,
    };
  }

  const citedIds = unique([].concat(...lines.map((l) => l.cites), nba.cites));
  const trail = ev
    .filter((i) => citedIds.includes(i.id))
    .map((i) => ({
      id: i.id,
      channel: i.channel,
      direction: i.direction,
      occurred_at: i.occurred_at,
      summary: redact(i.summary || ''),
    }));

  return {
    engine: ENGINE,
    note: 'Computed on the office server from this student\'s timeline. No network call, no model weights.',
    basis: {
      events: ev.length,
      channels,
      span_days: first && last ? Math.max(0, Math.round(((ts(last.occurred_at) || 0) - (ts(first.occurred_at) || 0)) / DAY_MS)) : 0,
      stage,
      days_since_last: sinceLast,
    },
    lines: lines.map((l) => ({ key: l.key, text: l.text, cites: unique(l.cites) })),
    next_best_action: { action: nba.action, why: nba.why, cites: unique(nba.cites), draft: nba.draft },
    trail,
  };
}

module.exports = { buildBrief, redact, topicOf, ENGINE };
