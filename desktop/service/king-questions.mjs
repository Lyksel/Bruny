import { randomUUID } from 'node:crypto';

// What King may do only after a yes. The question is asked by this program, not by the agent
// behind King, and only the person's own click answers it: King has no tool for that.
const quoted = name => `“${name}”`;
/** The question for an action, or null when it needs none. `find` reads names and refuses unknown IDs. */
export function kingQuestion(name, args = {}, find) {
  switch (name) {
    case 'control_window': return args.action === 'quit' ? { title: 'Quit Bruny?', text: 'Chats on this computer end. Chats on other computers go on.', yes: 'Yes, quit' } : null;
    case 'stop_chat': return { title: `Stop ${quoted(find.chat(args.id))}?`, text: 'What it is doing now ends. The tab and the conversation stay.', yes: 'Yes, stop' };
    case 'close_chat': return args.everywhere === true ? { title: `Close ${quoted(find.chat(args.id))} everywhere?`, text: 'It ends on all your devices. The conversation stays in History.', yes: 'Yes, close everywhere' } : null;
    case 'rewind_chat': return { title: `Go back in ${quoted(find.chat(args.id))}?`, text: 'Everything after the chosen message is dropped from the conversation.', yes: 'Yes, go back' };
    case 'recycle_file': return { title: 'Move to the recycle bin?', text: String(args.path || ''), yes: 'Yes, move it' };
    case 'manage_account': return args.action === 'remove' ? { title: `Remove the account ${quoted(find.account(args.agent, args.id))}?`, text: 'Bruny deletes its sign-in and the history of its chats on this computer.', yes: 'Yes, remove' } : null;
    default: return null;
  }
}

const refused = message => Object.assign(new Error(message), { status: 409 });
const NO = 'The user said no. Nothing was done. Do not try it again in this request.';

export class KingQuestions {
  /** `changed` tells the windows and the phone that the open questions are different now. */
  constructor({ changed = () => {}, patience = 120_000 } = {}) { Object.assign(this, { changed, patience }); this.open = new Map(); this.declined = new Set(); }
  /** Resolves after a yes. A no, no answer in time and the end of the request all refuse. */
  ask(question, operationId = '') {
    const key = `${operationId} ${question.title} ${question.text}`;
    // An agent that tries again after a no does not get to ask again.
    if (this.declined.has(key)) return Promise.reject(refused(NO));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const settle = (yes, message = NO) => {
        clearTimeout(timer); this.open.delete(id);
        if (yes) resolve(); else { this.declined.add(key); reject(refused(message)); }
        this.changed();
      };
      const timer = setTimeout(() => settle(false, 'The user did not answer the question in time. Nothing was done.'), this.patience); timer.unref?.();
      this.open.set(id, { id, operationId, question, settle });
      this.changed();
    });
  }
  /** The open questions of the requests that `mine` accepts, oldest first. */
  list(mine = () => true) { return [...this.open.values()].filter(item => mine(item.operationId)).map(({ id, question }) => ({ id, ...question })); }
  answer(id, yes, mine = () => true) {
    const item = this.open.get(id);
    if (!item || !mine(item.operationId)) throw refused('This question is not open any more.');
    if (typeof yes !== 'boolean') throw Object.assign(new Error('Answer yes or no.'), { status: 400 });
    item.settle(yes);
    return { answered: true };
  }
  // A request that ended cannot act any more, so its question goes too.
  end(operationId) {
    for (const item of [...this.open.values()]) if (item.operationId === operationId) item.settle(false, 'The request ended before the question was answered. Nothing was done.');
    for (const key of this.declined) if (key.startsWith(`${operationId} `)) this.declined.delete(key);
  }
  close() { for (const item of [...this.open.values()]) item.settle(false, 'Bruny is closing. Nothing was done.'); }
}
