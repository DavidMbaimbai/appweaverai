export const REPLY_INTENTS = ['positive', 'question', 'objection', 'unsubscribe', 'out_of_office', 'wrong_person', 'negative'] as const;
export type ReplyIntent = (typeof REPLY_INTENTS)[number];

export function classifyReplyIntent(subject: string | undefined, body: string): ReplyIntent {
  const text = `${subject ?? ''}\n${body}`.toLowerCase();
  if (/\b(out of office|auto.?reply|automatic reply|on leave|vacation)\b/.test(text)) return 'out_of_office';
  if (/\b(unsubscribe|opt[\s-]?out|remove me|stop emailing|do not email|don't email)\b/.test(text)) return 'unsubscribe';
  if (/\b(wrong person|not the right person|no longer work|left the company)\b/.test(text)) return 'wrong_person';
  if (/\b(no thanks|not interested|please don't|do not contact|stop contacting)\b/.test(text)) return 'negative';
  if (/\b(but|however|concern|expensive|too costly|not sure|issue|problem)\b/.test(text)) return 'objection';
  if (/\?|\b(how|what|when|where|can you|could you|would you)\b/.test(text)) return 'question';
  return 'positive';
}

export function deterministicReplyDraft(intent: ReplyIntent, senderName?: string) {
  const greeting = senderName ? `Hi ${senderName},` : 'Hi,';
  const body =
    intent === 'positive'
      ? `${greeting}\n\nThanks for getting back to us. I’d be happy to help with next steps. What would work best for you?`
      : intent === 'question'
        ? `${greeting}\n\nThanks for your question. I’ll review the details and come back with a clear answer shortly.`
        : intent === 'objection'
          ? `${greeting}\n\nThanks for sharing that concern. I appreciate the context and would be glad to clarify anything that would help.`
          : intent === 'wrong_person'
            ? `${greeting}\n\nThanks for letting me know. If there is a better contact for this, please feel free to point me in the right direction.`
            : `${greeting}\n\nThanks for letting us know. We’ll take care of this and won’t send further follow-ups.`;
  return { subject: 'Re: your message', body };
}
