// Finance and managers reach Hisaab in Slack (eve's built-in Slack channel,
// SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET). "@Hisaab queue" opens the queue;
// approvals and exception decisions show as buttons in the thread.
//
// Only finance and managers in the HR records can start a turn or press a
// button. If FINANCE_SLACK_CHANNEL_ID is set, mentions are accepted only in
// that channel (DMs are always accepted from finance and managers).
// The decision tools re-check every click on their own (lib/guard.ts).
import { defaultSlackAuth, slackChannel, type SlackMessage } from "eve/channels/slack";
import { personBySlackId } from "../lib/hr";

function reviewer(userId: string | undefined) {
  const person = userId ? personBySlackId(userId) : undefined;
  return person && (person.role === "finance" || person.role === "manager") ? person : undefined;
}

function allowedChannel(message: SlackMessage): boolean {
  const only = process.env.FINANCE_SLACK_CHANNEL_ID;
  return !only || message.channelId === only;
}

export default slackChannel({
  onAppMention(ctx, message) {
    if (message.author?.isBot || !reviewer(message.author?.userId) || !allowedChannel(message)) return null;
    return { auth: defaultSlackAuth(message, ctx) };
  },
  onDirectMessage(ctx, message) {
    if (message.author?.isBot || !reviewer(message.author?.userId)) return null;
    return { auth: defaultSlackAuth(message, ctx) };
  },
  onAnswers(ctx, submission) {
    if (!reviewer(submission.user.id)) return null;
    return { auth: ctx.defaultAuth };
  },
});
