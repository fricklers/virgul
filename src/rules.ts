const set = (text: string): string[] => text.trim().split(/\s+/);
const any = (words: Iterable<string>): string => `(?:${[...words].sort((a, b) => b.length - a.length).join('|')})`;

const IRREGULAR: Record<string, [string, string, string]> = Object.fromEntries(
  set(`
go:went:gone do:did:done see:saw:seen take:took:taken give:gave:given write:wrote:written eat:ate:eaten
drive:drove:driven begin:began:begun break:broke:broken choose:chose:chosen speak:spoke:spoken forget:forgot:forgotten
know:knew:known run:ran:run come:came:come become:became:become buy:bought:bought bring:brought:brought
think:thought:thought send:sent:sent spend:spent:spent build:built:built make:made:made have:had:had get:got:gotten
keep:kept:kept sleep:slept:slept meet:met:met tell:told:told say:said:said sell:sold:sold pay:paid:paid
teach:taught:taught catch:caught:caught hear:heard:heard hold:held:held win:won:won lose:lost:lost leave:left:left
find:found:found feel:felt:felt understand:understood:understood stand:stood:stood sit:sat:sat draw:drew:drawn
grow:grew:grown throw:threw:thrown fly:flew:flown show:showed:shown steal:stole:stolen wear:wore:worn
fall:fell:fallen drink:drank:drunk swim:swam:swum sing:sang:sung ride:rode:ridden wake:woke:woken hide:hid:hidden
read:read:read put:put:put let:let:let cut:cut:cut set:set:set
`).map((row) => {
    const [base = '', simple = '', part = ''] = row.split(':');
    return [base, [base, simple, part]];
  }),
);

const REGULAR = set(`
accept add agree allow answer arrive ask attend believe call cancel change check clean click close collaborate complete
confirm contact continue cook create decide deliver describe design develop discuss download enjoy explain finish fix
follow happen hate help hope improve install invite join learn like listen live look love manage move need offer open
order organize organise pick plan play prefer prepare present provide receive remember remove repeat reply return save schedule
share start stay stop study suggest support talk test travel try turn update upload use visit wait walk want watch wish
work
`);

const BASES = [...Object.keys(IRREGULAR), ...REGULAR];
const DOUBLED = new Set(set('get put let cut set run win sit swim begin stop plan forget prefer'));

const third = (verb: string): string => {
  if (verb === 'have') return 'has';
  if (/(?:s|x|z|ch|sh|o)$/.test(verb)) return `${verb}es`;
  return /[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ies` : `${verb}s`;
};
const ing = (verb: string): string => {
  if (verb === 'be') return 'being';
  if (DOUBLED.has(verb)) return `${verb}${verb.at(-1)}ing`;
  return /[^e]e$/.test(verb) ? `${verb.slice(0, -1)}ing` : `${verb}ing`;
};
const past = (verb: string): string => {
  if (IRREGULAR[verb]) return IRREGULAR[verb][1];
  if (DOUBLED.has(verb)) return `${verb}${verb.at(-1)}ed`;
  if (verb.endsWith('e')) return `${verb}d`;
  return /[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ied` : `${verb}ed`;
};
const participle = (verb: string): string => IRREGULAR[verb]?.[2] ?? past(verb);
const invert = (form: (verb: string) => string, verbs: string[] = BASES): Map<string, string> =>
  new Map(verbs.map((verb) => [form(verb), verb]));

const FROM_THIRD = invert(third);
const FROM_ING = new Map([...invert(ing), ['travelling', 'travel'], ['cancelling', 'cancel']]);
const AMBIGUOUS_PAST = new Set(set('found left felt saw fell read put let cut set ground'));
const FROM_PAST = new Map([...invert(past, Object.keys(IRREGULAR))].filter(([form]) => !AMBIGUOUS_PAST.has(form)));
const DISTINCT_PARTICIPLE = new Map(
  Object.values(IRREGULAR)
    .filter(([base, simple, part]) => part !== simple && part !== base && base !== 'get' && base !== 'show')
    .map(([, simple, part]): [string, string] => [part, simple]),
);
const FROM_SIMPLE = new Map([...DISTINCT_PARTICIPLE].map(([part, simple]): [string, string] => [simple, part]));

const BASE = any(BASES);
const THIRD = any(FROM_THIRD.keys());
const ING = any(FROM_ING.keys());
const PAST = any(FROM_PAST.keys());

const PLURAL: Record<string, string> = Object.fromEntries(
  set(`
friend:friends colleague:colleagues teammate:teammates thing:things reason:reasons problem:problems issue:issues
feature:features customer:customers client:clients project:projects idea:ideas person:people way:ways day:days
example:examples question:questions user:users designer:designers developer:developers employee:employees
product:products tool:tools page:pages task:tasks meeting:meetings option:options mistake:mistakes brother:brothers
sister:sisters student:students teacher:teachers book:books city:cities country:countries company:companies
`).map((pair) => {
    const [one = '', many = ''] = pair.split(':');
    return [one, many];
  }),
);
const SINGULAR: Record<string, string> = Object.fromEntries(Object.entries(PLURAL).map(([one, many]) => [many, one]));
const ONE = any(Object.keys(PLURAL));
const MANY = any(Object.keys(SINGULAR));

const START = `(?<=^[-*•"“(]?[ \\t]*|[.!?]["”)]?\\s+)`;
const CLAUSE = `(?<=^[-*•"“(]?[ \\t]*|[.!?;:]["”)]?\\s+|\\b(?:and|but|because|so|then),?\\s+)`;
const AFTER_NOUN = `(?=\\s*[.,!?;:)]|\\s*$|\\s+(?:is|are|was|were|has|have|had|will|would|can|could|who|that|which|to|in|on|at|from|with|for|about|and|but|because|when|if|or|today|tomorrow|yesterday|now|here|there|said|told|asked)\\b)`;
const SINCE = `(?:(?:19|20)\\d\\d|last|yesterday|childhood|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this morning)`;
const VERB_CONTEXT =
  '\\s+(?:to|for|on|at|in|from|with|about|until|since|right|home|back|here|there|outside|the|an?|my|your|his|her|our|their|me|you|him|us|them|it|all)\\b';
const ING_AFTER_HAVE = `(?=\\s+(?:(?:coming|going|trying|asking|thinking|leaving)(?:${VERB_CONTEXT}|\\s*[.,!?]|\\s*$)|(?:waiting|sitting|talking|walking|working)${VERB_CONTEXT}|(?:looking|making|using|having|doing)(?:\\s+\\w|\\s*[.,!?])|living\\s+(?:in|with|here|there|at)\\b|(?:reading|writing|running|buying|building|learning|studying)\\s+(?:the|an?|my|your|his|her|our|their|this|that|it|them)\\b))`;
const HAVE: Record<string, string> = {
  i: 'have',
  you: 'have',
  we: 'have',
  they: 'have',
  he: 'has',
  she: 'has',
  it: 'has',
};
const SUBJECT: Record<string, string> = { me: 'I', us: 'we', him: 'he', her: 'she', them: 'they', you: 'you' };
const OBJECT: Record<string, string> = { i: 'me', we: 'us', he: 'him', she: 'her', they: 'them', you: 'you', it: 'it' };
const article = (word: string): string => (/^(?:[aeio]|u(?!s|ni))/i.test(word) ? 'an' : 'a');

const PROFESSION = any(
  set(`
engineer designer developer programmer teacher doctor lawyer student manager freelancer founder writer artist
photographer architect nurse consultant accountant chef editor translator researcher director entrepreneur
`),
);
const ROLE = `(?:(?:software|product|graphic|web|frontend|backend|senior|junior|project|freelance|university)\\s+){0,2}${PROFESSION}`;
const OWNED = any(
  set('car house laptop phone bike ticket question idea problem meeting appointment suggestion job dog cat'),
);
const PERSON = any(
  set('brother sister mother father mom mum dad friend wife husband boss manager colleague teacher neighbor neighbour'),
);
const ER = any(
  set(
    'better easier faster bigger smaller cheaper taller older younger stronger harder simpler higher lower larger longer shorter quicker safer worse',
  ),
);
const EST = any(
  set(
    'best easiest fastest biggest smallest cheapest tallest oldest youngest strongest hardest simplest highest lowest largest longest shortest smartest worst',
  ),
);
const MASS = any(
  set('information advice feedback homework equipment furniture luggage software research knowledge progress'),
);
const COUNTABLE = any(
  set(
    'people things problems bugs errors users customers steps clicks features meetings options items tasks mistakes words questions issues friends projects changes',
  ),
);
const TIMED = any(
  set(
    'call come go leave start begin do finish join meet pay buy send reply return move visit help eat cook sleep fix deliver travel work play stop continue',
  ),
);
const NOT_A_TIME = '(?!(?:day|date|time|moment|hour|week|month|year|night|morning|afternoon|evening)s?\\b)';
const TIMED_OBJECT = `(?:\\s+(?:(?:to|at|for|with|from|in)\\s+)?(?:(?:the|an?|my|your|his|her|our|their|this|that)\\s+${NOT_A_TIME}\\w+|you|him|her|us|them|me|it|this|that|back|home|there|here|again|over|off|out|up|down|away|work)){0,3}`;
const SOFT_PASSIVE: Record<string, string> = {
  send: 'sent',
  spend: 'spent',
  give: 'given',
  write: 'written',
  wrote: 'written',
  take: 'taken',
  took: 'taken',
  choose: 'chosen',
  chose: 'chosen',
  forget: 'forgotten',
  forgot: 'forgotten',
  break: 'broken',
  broke: 'broken',
  steal: 'stolen',
  stole: 'stolen',
  speak: 'spoken',
  spoke: 'spoken',
  eat: 'eaten',
  ate: 'eaten',
  did: 'done',
  gave: 'given',
  drew: 'drawn',
  threw: 'thrown',
};

const ALSO_NOUN = set(`
answer build call cancel change check click contact cut design draw drive fix follow hold let look move offer open order
pick plan play put read remove repeat reply return run save schedule set share show start stop study support talk test turn
update upload use visit walk watch work
`);
const ID_WOULD = any([
  ...BASES.filter((verb) => !['like', 'need', 'let', 'come'].includes(verb) && !ALSO_NOUN.includes(verb)),
  ...set('be say recommend appreciate been thought hoped'),
  'need(?!\\s+(?:not|be)\\b)',
  `let(?!\\s+us\\s+${BASE}\\b)`,
  'come(?!\\s+(?:first|last|before|after)\\b)',
  'rather(?!\\s+than\\b)',
  `better(?=\\s+(?:not|be|${BASE})\\b|\\s*[.!?]|\\s*$)`,
  'gone(?=\\s+\\w)',
  '(?:seen|forgotten|known|eaten|spoken|heard)(?=\\s+(?:about|of|that|this|the|to\\s+(?:him|her|them))\\b)',
]);
const ID_ADVERB = '(?:(?:really|also|still|just|never|probably|definitely|even|already|always)\\s+)?';
const ID_AFTER_AND = '(?:like\\s+to|love|prefer|appreciate|rather(?!\\s+than)|been)';
const ID_LIKE =
  'like(?!\\s*[\'"%=\\d])(?!\\s+(?:the|this|that|these|those|an?|any|every|all|my|our)\\s+(?:\\w+\\s+)?(?:is|are|was|were|has|must|can|should|will)\\b)';
const PERSONAL = '(?:i|we|they|you|he|she|it)';
const TOLD_BEFORE_AND = `${CLAUSE}(?:(?:(?:i|we|you|he|she)(?:'m|'re|'s|\\s+(?:am|is|are|was|were|feel|felt|got))\\s+(?:(?:very|so|really|too|pretty|quite|not|already|still)\\s+)?(?!(?:the|an?|my|your|name|email|type|key|not)\\b)\\w+)|it(?:'s|\\s+(?:is|was|got))\\s+(?:(?:very|so|really|too|pretty|quite|getting)\\s+)?(?:late|early|cold|hot|warm|dark|raining|fun|nice|great|lovely|good|bad)|i\\s+(?:\\w+\\s+){1,5}(?:it|him|them|there|here|home|now|today|tomorrow|yesterday)),?\\s+and\\s+`;

const PARTICIPLE = any(new Set(Object.values(IRREGULAR).map(([, , part]) => part)));

const HELPER = `(?:am|(?:is|are|was|were|could|would|should)(?:n't)?|can(?:'t)?|will|won't|don't|doesn't|didn't|(?:do|does|did)(?=\\s+not\\b)|(?:have|has)(?:n't)?(?=\\s+(?:been|${PARTICIPLE}|\\w+ed)\\b))`;
const PLANNED = `(?:meeting|appointment|party|event|deadline|class|exam|interview|flight|lunch|dinner|launch|demo|workshop|lesson|match|game|concert|birthday|delivery|(?:the|an?|our|my|your|this|next)\\s+call)s?`;
const WEEKDAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
const PAST_LOOKALIKE = any(
  set(`
need seed feed speed weed breed deed creed greed shed sled hundred sacred naked limited unlimited mixed
detailed advanced
`),
);
const MORE_PAST = set(`
arose awoke bade beat beaten begot bent bet bit bitten bled blew blown bound bred burnt burst cast clung
cost crept dealt dreamt dug fed fled flung forbade forgave forgiven fought froze frozen ground hit hove hung
hurt knelt laid leapt learnt led lent lit meant misread mistook mown overcame overheard overslept overtook
proved quit rang rebuilt rent reset rid risen rose sank sewn shaved shed shone shook shot shrank shrunk shut
slew slid slit slung smelt sought sown spat sped spelt spilt split spoiled spoilt sprang spread sprung spun
stank strewn stricken strode strove struck strung stuck stung stunk sunk swept swollen swore sworn swung
thrust tore torn trod trodden undertook undid upset wept withdrew withstood wound wove woven wrung
`);
const ANY_PAST = any([...Object.values(IRREGULAR).flat(), ...MORE_PAST]);
const PAST_FORM = `(?:\\w+ed|${any([...Object.values(IRREGULAR).flatMap(([base, ...forms]) => forms.filter((form) => form !== base)), ...MORE_PAST])})`;
const DETERMINER = '(?:the|an?|this|that|these|those|my|your|his|her|our|their|some|two|three)';
const LINKING = any(
  set(`
except besides despite beyond plus minus versus vs via per bar barring save upon near above below under
beneath beside among across along alongside amid past toward towards throughout within without opposite
including excluding unless whereas though although while whether nor yet every each neither not even
especially particularly maybe perhaps mostly almost nearly whatever whenever once worth
`),
);
const PLAIN_WORD = `(?!(?:${PERSONAL}|${DETERMINER}|who|that|which|what|how|where|when|why|because|if|since|until|till|from|of|by|than|as|or|and|but|so|due|to|at|in|on|with|for|about|around|over|during|before|after|into|onto|through|between|against|behind|like|unlike|regarding|concerning|covering|${LINKING}|was|were|had|is|are|has|have|did|\\w+ed|${PAST}|${ANY_PAST})\\b)\\w+`;
const THING = `${DETERMINER}\\s+${PLAIN_WORD}(?:\\s+${PLAIN_WORD})?`;
const PLACE = `(?:there|here|home|out|back|up|(?:to|at|in|on|with)\\s+(?:${THING}|${PLAIN_WORD}))`;
const PLAIN_OBJECT = `(?:\\s+(?:(?:him|her|it|you|them|me|us|this|that)(?:\\s+${THING})?|${THING}|${PLAIN_WORD}(?:\\s+${THING})?|\\w+ing\\s+${PLAIN_WORD}))?(?:\\s+${PLACE})?(?:\\s+(?:just|only))?`;

const lower = (value: string): string => value.toLowerCase();

const FILLER =
  '(?:not|been|being|already|always|ever|never|just|still|now|even|also|here|there|today|tonight|tomorrow|yesterday|then|again|right|wrong|next|first|later|instead|me|you|him|her|us|them|it|this|that|about|of|for|with|from|to|at|in|on|up|down|out|off|over|into|by|\\w+ly|\\w+ing)';
const AFTER_LINK = `(?:(?:so|very|too)\\s+\\w+|(?:the|an?|my|your|our|his|their|last)\\s+(?!${PAST_FORM}\\b)\\w+|(?:this|next)\\s+(?!\\w+s\\b|${PAST_FORM}\\b)\\w+|(?:about|of|for|with|from|to|at|in|on|into|by)\\s+(?:\\w+ss|(?!\\w+s\\b|${PAST_FORM}\\b)\\w+))`;
const QUESTION_TAIL = new RegExp(
  `^(?:\\s+(?:not|been|being|already|always|ever|never|just|still|now|even|also|\\w+ly|so|very|too)\\b)*(?:\\s+(?:\\w+ss|(?!\\w+s\\b)\\w+))?(?:\\s+(?:${AFTER_LINK}|${FILLER})(?!\\w))*\\s*$`,
  'iu',
);
const SECOND_VERB = new RegExp(
  `\\s\\w+\\s(?:.*\\s)?(?<!\\b(?:so|very|too|not|been|being|get|getting|feel|feeling|already|always|to|the|an?)\\s+)${PAST_FORM}\\b|\\b(?:this|that|it|him|her|me|you|us|them|here|there)\\s+\\w*[^s\\W]s\\b|\\b(?:\\w+n't|depends|matters)(?!\\w)|\\s\\w+\\s.*\\b\\w*[^s\\W]s\\s+(?:me|you|us|him|them|everyone|people)\\b`,
  'iu',
);
const NOW_THEN_PAST = new RegExp(`^\\s+(?:now|\\w+ly)\\s+(?:\\w+ly\\s+)?${PAST_FORM}\\b`, 'iu');
const BEEN_THEN_PAST = new RegExp(`\\bbeen\\s+(?:\\w+ly\\s+)?${PAST_FORM}\\b`, 'iu');
const readsAsQuestion = (word: string, helper: string, rest: string): boolean => {
  const canBeSubject =
    /^wh(?:at|o)\b/i.test(word) || (/^(?:where|how)$/i.test(word) && /^(?:am|is|are|was|were|have|has)/i.test(helper));
  return canBeSubject
    ? QUESTION_TAIL.test(rest) && !NOW_THEN_PAST.test(rest) && !(/^where$/i.test(word) && BEEN_THEN_PAST.test(rest))
    : !SECOND_VERB.test(rest);
};

const HAS_PARTICIPLE = new RegExp(
  `^\\s+(?:(?:not|already|ever|never|always|just)\\s+)?(?:been|${PARTICIPLE}|\\w+ed)\\b`,
  'iu',
);

const NO_OBJECT_NEEDED = new Set(
  set(`
arrived left returned gone come died graduated resigned quit retired slept worked moved landed travelled traveled
started finished begun met talked spoken eaten called won joined
`),
);
const VERBS = new Set(BASES);
const timeIsObject = (verb: string, between: string, time: string): boolean => {
  if (verb === 'been' && /^\s+(?:\w+ly\s+)?\w+ing\b/i.test(between)) return true;
  if (!/^(?:last|yesterday)/i.test(time)) return false;
  const words = between
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '' && !/^(?:just|only)$/i.test(word));
  const last = words.at(-1) ?? '';
  const before = words.at(-2) ?? '';
  if (words.every((word) => /^(?:out|back|up|off|away|down|apart|again|\w+ly)$/i.test(word)))
    return !NO_OBJECT_NEEDED.has(verb);
  if (/^to$/i.test(before)) return !/^(?:\p{Lu}.*|work|school|bed|church|town|court|lunch|dinner)$/u.test(last);
  if (/(?<!^(?:every|any|some|no)th)ing$/i.test(last)) return !new RegExp(`^${DETERMINER}$`, 'i').test(before);
  if (/^(?:shown|given)$/.test(verb)) return words.length === 1;
  return words.length > 2 && (VERBS.has(lower(last)) || verb === 'helped' || verb === 'let');
};
const pick = (table: Record<string, string>, key: string): string[] | null => {
  const value = table[lower(key)];
  return value === undefined ? null : [value];
};
type Groups = Record<'x' | 'a' | 'b' | 'd' | 'n' | 'o' | 's' | 't' | 'v' | 'w', string>;
type Match = { groups: Groups; index: number; input: string };
type Fixer = (match: Match) => (string | undefined)[] | null;
type Rule = {
  id: string;
  message: string;
  pattern: RegExp;
  fix: Fixer;
  bad: [wrong: string, right: string][];
  ok: string[];
  strict: boolean;
};

const rule = (
  id: string,
  message: string,
  source: string,
  fix: Fixer,
  bad: Rule['bad'],
  ok: string[],
  strict = false,
): Rule => ({
  id,
  message,
  pattern: new RegExp(source.replaceAll('\\s+', '\\s{1,3}'), 'dgimu'),
  fix,
  bad,
  ok,
  strict,
});

export const RULES: Rule[] = [
  rule(
    'modal-third-person',
    'Use the base form of the verb after a helper verb.',
    `(?<=\\b[\\w']+\\s+(?:can|could|would|should|must|might|will|can't|couldn't|won't|wouldn't|shouldn't|cannot)\\s+(?:not\\s+|also\\s+|always\\s+|never\\s+|only\\s+)?)(?<!\\b(?:the|a|an|my|your|his|her|our|their|free|good|ill)\\s+(?:can|will|might|must)\\s+)(?<x>${THIRD})\\b(?![-'])`,
    (m) => [FROM_THIRD.get(lower(m.groups.x))],
    [
      ['She can sings very well.', 'She can sing very well.'],
      ['The team should checks it.', 'The team should check it.'],
    ],
    ['The will needs a signature.', 'Can plays be art?', 'She can sing.'],
  ),
  rule(
    'modal-past',
    'Use the base form of the verb after a helper verb.',
    `(?<=\\b(?:can|could|would|should|must|can't|couldn't|won't|wouldn't|shouldn't|cannot)\\s+(?:not\\s+)?)(?<x>${PAST})\\b(?![-'])`,
    (m) => [FROM_PAST.get(lower(m.groups.x))],
    [['We could went later.', 'We could go later.']],
    ['She could have gone.', 'We could go later.'],
  ),
  rule(
    'do-not-finite',
    'Use the base form of the verb after "do", "does" or "did".',
    `(?<=\\b(?:don't|doesn't|didn't|(?:do|does|did)\\s+not)\\s+)(?<x>${THIRD}|${PAST})\\b(?![-'])`,
    (m) => [FROM_THIRD.get(lower(m.groups.x)) ?? FROM_PAST.get(lower(m.groups.x))],
    [
      ["She doesn't likes it.", "She doesn't like it."],
      ['I did not went there.', 'I did not go there.'],
    ],
    ["She doesn't like it.", 'He does not left-align text.'],
  ),
  rule(
    'do-question-finite',
    'Use the base form of the verb in a question with "do", "does" or "did".',
    `(?<=${START}(?:(?:what|where|when|why|how|who)\\s+)?(?:do|does|did)\\s+(?:he|she|it|i|you|we|they|(?:this|that|the|your|my)\\s+\\w+)\\s+)(?<x>${THIRD}|${PAST})\\b(?=[^.!?\\n]{0,80}\\?)`,
    (m) => [FROM_THIRD.get(lower(m.groups.x)) ?? FROM_PAST.get(lower(m.groups.x))],
    [
      ['Does he works here?', 'Does he work here?'],
      ['Did you went home?', 'Did you go home?'],
      ['What does this button does?', 'What does this button do?'],
    ],
    ['Does he work here?', 'Did you see it?'],
  ),
  rule(
    'modal-to',
    'Drop "to" after this helper verb.',
    `(?<=\\b(?:should|must|shouldn't|mustn't)\\s+)(?<x>to\\s+)(?=${BASE}\\b)`,
    () => [''],
    [['You should to try it.', 'You should try it.']],
    ['You ought to try it.', 'You have to try it.'],
  ),
  rule(
    'modal-question-to',
    'Drop "to" after this helper verb.',
    `(?<=\\b(?:can|could|should|would|may)\\s+(?:i|you|we|he|she|they)\\s+)(?<x>to\\s+)(?=${BASE}\\b)`,
    () => [''],
    [['Can I to ask something?', 'Can I ask something?']],
    ['Can I ask something?', 'He did all he could to help.'],
  ),
  rule(
    'to-finite',
    'Use the base form of the verb after "to".',
    `(?<=\\b(?:want|wants|wanted|need|needs|needed|have|has|had(?!\\s+to\\s+${THIRD})|try|going|able|decided|like|forgot|plan)\\s+to\\s+)(?<x>${THIRD}|${PAST})\\b(?![-'])`,
    (m) => [FROM_THIRD.get(lower(m.groups.x)) ?? FROM_PAST.get(lower(m.groups.x))],
    [
      ['I need to went home.', 'I need to go home.'],
      ['We have to makes a choice.', 'We have to make a choice.'],
    ],
    ['I need to go home.', 'The changes we had to plans were small.'],
  ),
  rule(
    'have-simple-past',
    'Use the past participle after "have".',
    `(?<=\\b(?:have|has|had|haven't|hasn't|hadn't|i've|we've|they've|you've)\\s+(?:not\\s+|never\\s+|already\\s+|just\\s+)?)(?<x>${any(FROM_SIMPLE.keys())})\\b(?!-)(?!\\s+blade)`,
    (m) => [FROM_SIMPLE.get(lower(m.groups.x))],
    [
      ['I have already wrote it.', 'I have already written it.'],
      ['They have went home.', 'They have gone home.'],
    ],
    ['I have written it.', 'What we have shows promise.'],
  ),
  rule(
    'have-ing',
    'Use a form of "be" before an "-ing" verb.',
    `(?:${CLAUSE}|(?<=\\b(?:when|while|if|since)\\s+))(?<s>i|we|they|you|he|she)(?:\\s+|(?=['’]))(?<x>have|has|had|['’]ve)${ING_AFTER_HAVE}`,
    (m) => {
      const subject = lower(m.groups.s);
      if (/^['’]/.test(m.groups.x)) return [`${m.groups.x} been`];
      const single = subject === 'i' || subject === 'he' || subject === 'she';
      if (lower(m.groups.x) === 'had') return [single ? 'was' : 'were', 'had been'];
      return [`${HAVE[subject]} been`, { i: 'am', he: 'is', she: 'is' }[subject] ?? 'are'];
    },
    [
      ['When I had coming home, it rained.', 'When I was coming home, it rained.'],
      ['She has waiting for you.', 'She has been waiting for you.'],
      ['We have working on it.', 'We have been working on it.'],
      ['I have looking for a job.', 'I have been looking for a job.'],
      ["I've looking for it.", "I've been looking for it."],
      ['We have making progress.', 'We have been making progress.'],
      ['I have living here for years.', 'I have been living here for years.'],
      ['They have running the tests.', 'They have been running the tests.'],
    ],
    [
      'He got what he had coming.',
      'It was the best thing we had going.',
      'I had it coming.',
      'We have working code.',
      'I had been waiting.',
      'They have walking shoes.',
      'We have waiting lists.',
      'I have reading to do.',
      'We have running water.',
      'We have living rooms.',
      'We have talking points.',
      'They have sitting rooms.',
      'We have waiting',
      'They have asking prices.',
    ],
  ),
  rule(
    'pronoun-participle',
    'This form needs "have", or use the simple past.',
    `${CLAUSE}(?<s>i|we|they|you|he|she)\\s+(?<x>${any(set('seen done gone taken given written eaten driven begun chosen spoken forgotten known drawn'))})\\b`,
    (m) => [DISTINCT_PARTICIPLE.get(lower(m.groups.x)), `${HAVE[lower(m.groups.s)]} ${m.groups.x}`],
    [
      ['I seen it yesterday.', 'I saw it yesterday.'],
      ['He done the work.', 'He did the work.'],
    ],
    ['Have I seen it?', 'I have seen it.', 'What have they done?'],
  ),
  rule(
    'passive-base',
    'Use the past participle after "was", "were" or "been".',
    `(?<!\\b(?:do|did|does|done|doing|is|step|goal|job|thing|plan|idea|option|solution|mistake|trick|alternative)\\b[^.?!\\n]{0,60})(?<=\\b(?:was|were|been|wasn't|weren't)\\s+(?:not\\s+|just\\s+|already\\s+)?)(?<x>${any(Object.keys(SOFT_PASSIVE))})\\b(?=\\s*[.,!?]|\\s*$|\\s+(?:to|by|yesterday|in|on|at|from|last|before|today|and|out|away|for)\\b)`,
    (m) => [SOFT_PASSIVE[lower(m.groups.x)]],
    [
      ['The data was send yesterday.', 'The data was sent yesterday.'],
      ['It was wrote by hand.', 'It was written by hand.'],
    ],
    ['All I had to do was send it.', 'The data was sent.', 'What they did was write to him.'],
  ),
  rule(
    'plural-pronoun-was',
    'Use "were" or "are" with this subject.',
    `${CLAUSE}(?:we|they|you)\\s+(?<x>was|wasn't|is|isn't|has|hasn't)\\b`,
    (m) =>
      pick(
        { was: 'were', "wasn't": "weren't", is: 'are', "isn't": "aren't", has: 'have', "hasn't": "haven't" },
        m.groups.x,
      ),
    [
      ['We was late.', 'We were late.'],
      ['They has a new office.', 'They have a new office.'],
    ],
    ['We were late.', 'The person who hired you was late.'],
  ),
  rule(
    'singular-pronoun-have',
    'Use "has" or "is" with this subject.',
    `${START}(?:he|she|it)\\s+(?<x>have|haven't|are|aren't|don't)\\b`,
    (m) => pick({ have: 'has', "haven't": "hasn't", are: 'is', "aren't": "isn't", "don't": "doesn't" }, m.groups.x),
    [
      ['She have two cats.', 'She has two cats.'],
      ["It don't matter.", "It doesn't matter."],
    ],
    ['She has two cats.', 'Does she have two cats?'],
  ),
  rule(
    'this-are',
    'Match "this" or "these" with the verb.',
    `${START}(?<x>this\\s+are|(?:these|those)\\s+(?:is|was|has))\\b`,
    (m) =>
      ({
        'this are': ['these are', 'this is'],
        'these is': ['these are', 'this is'],
        'those is': ['those are', 'that is'],
        'these was': ['these were', 'this was'],
        'those was': ['those were', 'that was'],
        'these has': ['these have', 'this has'],
        'those has': ['those have', 'that has'],
      })[lower(m.groups.x).replace(/\s+/g, ' ')] ?? null,
    [
      ['This are the new designs.', 'These are the new designs.'],
      ['These is mine.', 'These are mine.'],
    ],
    ['These are the new designs.', 'The things that are missing.'],
  ),
  rule(
    'there-is-many',
    'Use "are" or "were" before a plural.',
    `\\bthere\\s+(?<x>is|was)(?=\\s+(?:also\\s+|still\\s+|not\\s+)?(?:(?:so\\s+|too\\s+)?many|(?:less|fewer)(?=\\s+${COUNTABLE}\\b)|several|a\\s+few|two|three|four|five|six|seven|eight|nine|ten)\\s+(?!a\\b|years|months|weeks|days|hours|minutes|seconds|inches|feet|miles|pounds|dollars|percent|hundred|thousand|million))(?!\\s+\\w+-)`,
    (m) => [lower(m.groups.x) === 'is' ? 'are' : 'were'],
    [
      ['There is many people here.', 'There are many people here.'],
      ['There was three errors.', 'There were three errors.'],
    ],
    ['There is many a reason.', 'There was two inches of snow.', 'There is two-factor login.'],
  ),
  rule(
    'everyone-have',
    'Words like "everyone" take a singular verb.',
    `${START}(?:everyone|everybody|someone|somebody|nobody|no one|anyone|anybody|everything|nothing)\\s+(?<x>have|are|don't|want|need|know|think|like|agree|seem)\\b(?<!\\b(?:nothing|something|everything)\\s+like)(?![^.!?\\n]*\\?)`,
    (m) => [{ have: 'has', are: 'is', "don't": "doesn't" }[lower(m.groups.x)] ?? third(lower(m.groups.x))],
    [
      ['Everyone have their own opinion.', 'Everyone has their own opinion.'],
      ['Everybody want a faster checkout.', 'Everybody wants a faster checkout.'],
    ],
    [
      'Does everyone have a laptop?',
      'We demand that everyone have access.',
      'Let everyone know.',
      'Anyone know the answer?',
      'Nothing like a good walk.',
    ],
  ),
  rule(
    'people-is',
    '"People" takes a plural verb.',
    `${START}(?:(?:many|most|some|these|those|other|young)\\s+)?people\\s+(?<x>is|was|has|doesn't)\\b`,
    (m) => pick({ is: 'are', was: 'were', has: 'have', "doesn't": "don't" }, m.groups.x),
    [['People is waiting.', 'People are waiting.']],
    ['A group of people is waiting.', 'People are waiting.'],
  ),
  rule(
    'one-of-singular',
    'Use the plural after "one of".',
    `\\bone\\s+of\\s+(?:my|our|your|his|her|their|the|these|those)\\s+(?:(?:most\\s+\\w+|${EST}|main|first|other|new|old|close)\\s+)?(?<x>${ONE})\\b${AFTER_NOUN}`,
    (m) => [PLURAL[lower(m.groups.x)]],
    [
      ['One of my friend is coming.', 'One of my friends is coming.'],
      ['It is one of the best tool for this.', 'It is one of the best tools for this.'],
    ],
    ['One of my friends is coming.', 'One of the user interfaces broke.', "One of my friend's cats ran."],
  ),
  rule(
    'one-of-are',
    '"One of" takes a singular verb.',
    `${START}one\\s+of\\s+(?:my|our|your|his|her|their|the|these|those)\\s+(?:\\w+\\s+)?${MANY}\\s+(?<x>are|were|have)\\b`,
    (m) => pick({ are: 'is', were: 'was', have: 'has' }, m.groups.x),
    [['One of the reasons are cost.', 'One of the reasons is cost.']],
    ['One of the reasons is cost.', 'One of the things that are missing is this.'],
  ),
  rule(
    'head-noun-agreement',
    'The verb belongs to the first noun, which is singular.',
    `${START}(?:the|this|my|our)\\s+(?:list|quality|price|cost|purpose|status|size|amount|name|colou?r|meaning|goal|owner|author|title)\\s+of\\s+(?:(?:the|my|our|these|those)\\s+)?(?:\\w+\\s+)?\\w{2,}(?<!ss|us|is)s\\s+(?<x>are|were|have)\\b`,
    (m) => pick({ are: 'is', were: 'was', have: 'has' }, m.groups.x),
    [['The list of items are on the desk.', 'The list of items is on the desk.']],
    ['A number of people are here.', 'The list of items is on the desk.', 'The group of friends are here.'],
  ),
  rule(
    'every-plural',
    'Use the singular after "every", "each" or "another".',
    `\\b(?:every|each|another(?!\\s+people))\\s+(?<x>${MANY}|weeks|months|years|times)\\b${AFTER_NOUN}`,
    (m) => [SINGULAR[lower(m.groups.x)] ?? m.groups.x.slice(0, -1)],
    [
      ['I go there every days.', 'I go there every day.'],
      ['Each users has a role.', 'Each user has a role.'],
    ],
    ['Every 5 days we meet.', 'I go there every day.'],
  ),
  rule(
    'this-plural',
    'Use "these" or "those" with a plural.',
    `(?<x>\\b(?:this|that))(?=\\s+(?:things|problems|people|days|ideas|options|features|customers|colleagues|mistakes|tasks)\\b)(?<!\\b(?:believe|think|say|said|know|so|all|sure|shows|means|is|was|fact|hope|but|and|than)\\s+that)`,
    (m) => (lower(m.groups.x) === 'this' ? ['these'] : null),
    [
      ['This things take time.', 'These things take time.'],
      ['I like this people.', 'I like these people.'],
    ],
    ['I know that people care.', 'These things take time.'],
  ),
  rule(
    'these-singular',
    'Use "this" or "that", or make the noun plural.',
    `(?<x>\\b(?<d>these|those)\\s+(?<n>${ONE}))\\b${AFTER_NOUN}`,
    (m) => [
      `${m.groups.d} ${PLURAL[lower(m.groups.n)]}`,
      `${lower(m.groups.d) === 'these' ? 'this' : 'that'} ${m.groups.n}`,
    ],
    [['I fixed these issue today.', 'I fixed these issues today.']],
    ['These user interfaces work.', 'I fixed these issues.'],
  ),
  rule(
    'much-countable',
    'Use "many" with things you can count.',
    `(?<x>\\bmuch)(?=\\s+(?:things|problems|bugs|users|customers|options|questions|mistakes|friends|projects)\\b|(?<=\\b(?:so|too)\\s+much)\\s+people\\b)(?<!\\b(?:very|pretty|matters?|as)\\s+much)`,
    () => ['many'],
    [
      ['How much bugs are left?', 'How many bugs are left?'],
      ['There were too much people.', 'There were too many people.'],
    ],
    ['How much time?', 'It shows how much people care.', 'Thank you very much people.'],
  ),
  rule(
    'many-uncountable',
    'Use "much" with things you cannot count.',
    `(?<x>\\bmany)(?=\\s+${MASS}\\b${AFTER_NOUN})`,
    () => ['much'],
    [['We do not have many information.', 'We do not have much information.']],
    ['Many software companies fail.', 'We do not have much information.'],
  ),
  rule(
    'a-uncountable',
    'This noun does not take "a" or "an".',
    `(?<x>\\b(?:a|an)\\s+(?<n>${MASS}))\\b${AFTER_NOUN}(?!\\s+(?:and|or)\\b)`,
    (m) => (lower(m.groups.n) === 'knowledge' ? null : [m.groups.n, `some ${m.groups.n}`]),
    [
      ['Can you give me an advice?', 'Can you give me advice?'],
      ['I have a feedback for you.', 'I have feedback for you.'],
    ],
    ['Fill in a feedback form.', 'She has a knowledge of art.'],
  ),
  rule(
    'less-countable',
    'Use "fewer" with things you can count.',
    `(?<x>\\bless)(?=\\s+${COUNTABLE}\\b)`,
    () => ['fewer'],
    [['There are less bugs now.', 'There are fewer bugs now.']],
    ['There is less noise now.', 'It is less problematic.'],
    true,
  ),
  rule(
    'double-comparative',
    'Use one comparative, not two.',
    `(?<x>\\b(?:more\\s+(?=${ER}\\b)|most\\s+(?=${EST}\\b)))`,
    () => [''],
    [
      ['It is more cheaper this way.', 'It is cheaper this way.'],
      ['She is the most smartest person.', 'She is the smartest person.'],
    ],
    ['It is more expensive.', 'We need more fast machines.'],
  ),
  rule(
    'comparative-then',
    'Use "than" in a comparison.',
    `(?<=\\b(?:more|less|${ER}|rather)\\s+(?:\\w+\\s+)?)(?<!\\b(?:once|got|get|gets|bit|little)\\s+(?:more|less|better|worse)\\s+)(?<x>then)(?=\\s+(?:a|an|the|i|you|he|she|we|they|me|him|her|us|them|my|your|our|his|their|this|that|\\d+|ever|before|expected)\\b)(?<!\\b(?:more|less|better)\\s+(?:and|or|but|if)\\s+then)`,
    () => ['than'],
    [
      ['This is better then the old one.', 'This is better than the old one.'],
      ['It is more expensive then that.', 'It is more expensive than that.'],
    ],
    ['It got better then the rain came.', 'This is better than that.'],
  ),
  rule(
    'sentence-than',
    'Use "then" for time or order.',
    `${START}(?<x>than)(?=\\s+(?:i|we|he|she|they|it|you|the|my)\\b)`,
    () => ['then'],
    [['Than we went home.', 'Then we went home.']],
    ['It is bigger than we thought.', 'Then we went home.'],
  ),
  rule(
    'look-forward-base',
    'Use the -ing form after "look forward to".',
    `(?<=\\blook(?:s|ing|ed)?\\s+forward\\s+to\\s+)(?<x>meet|hear|see|get|have|receive|learn|discuss|join|speak|talk|know|be|collaborate|continue|build|go|do|make|start|(?:work|chat)(?=\\s+(?:with|on|together|at)\\b))\\b(?!-)`,
    (m) => [ing(lower(m.groups.x))],
    [
      ['I look forward to meet you.', 'I look forward to meeting you.'],
      ['Looking forward to work with you.', 'Looking forward to working with you.'],
    ],
    ['I look forward to work that challenges me.', 'I look forward to meeting you.'],
  ),
  rule(
    'used-to-base',
    'Use the -ing form when "used to" means "accustomed to".',
    `(?<=\\b(?:i'm|i\\s+am|we're|we\\s+are|you're|they're|get|getting|got)\\s+(?:not\\s+)?used\\s+to\\s+)(?<x>do|have|see|get|make|be|live|speak|eat|(?:work|sleep|wake|travel)(?=\\s+(?:from|with|on|in|at|up|late|early|alone|\\w+ly)\\b))\\b`,
    (m) => [ing(lower(m.groups.x))],
    [['I am used to work from home.', 'I am used to working from home.']],
    ['I used to work from home.', 'It is used to make bread.', 'I am used to working late.'],
  ),
  rule(
    'preposition-base',
    'Use the -ing form after this word.',
    `\\b(?:(?:without|before|after|instead\\s+of)\\s+)(?<x>to\\s+(?<v>${BASE}))\\b`,
    (m) => [ing(lower(m.groups.v))],
    [['Call me before to go.', 'Call me before going.']],
    ['He decided instead to go.', 'Call me before going.'],
  ),
  rule(
    'thanks-for-base',
    'Use the -ing form after "for".',
    `(?<=\\b(?:thanks|thank\\s+you)\\s+(?:so\\s+much\\s+|a\\s+lot\\s+)?for\\s+)(?<x>(?:help|share|let|send|check|join|come|make|take|give|tell|invite|answer|explain|write|be|have)(?=\\s+(?:me|us|this|that|the|your|my|it|here|back|a)\\b))`,
    (m) => [ing(lower(m.groups.x))],
    [['Thanks for share the document.', 'Thanks for sharing the document.']],
    ['Thanks for help with this.', 'Thanks for sharing it.'],
  ),
  rule(
    'explain-me',
    'You explain something to someone.',
    `(?<x>\\b(?<v>explain|explains|explained|explaining)\\s+(?<o>me|us|him|them)(?:\\s+(?<t>this|that|it)(?=\\s*[.,!?]|\\s*$))?)(?=\\s*[.,!?]|\\s*$|\\s+(?:the|a|an|how|what|why|when|where|your|my|his|their|about|this|that)\\b)`,
    (m) => [m.groups.t ? `${m.groups.v} ${m.groups.t} to ${m.groups.o}` : `${m.groups.v} to ${m.groups.o}`],
    [
      ['Can you explain me this?', 'Can you explain this to me?'],
      ['He explained me the problem.', 'He explained to me the problem.'],
    ],
    ['Can you explain it to me?', 'It explains him well.'],
  ),
  rule(
    'suggest-object-to',
    'Use "suggested that I go", not "suggested me to go".',
    `(?<x>\\b(?<v>suggest|suggests|suggested)\\s+(?:to\\s+)?(?<o>me|us|him|her|them|you)\\s+to)(?=\\s+${BASE}\\b)`,
    (m) => [`${m.groups.v} that ${SUBJECT[lower(m.groups.o)]}`],
    [['He suggested me to go there.', 'He suggested that I go there.']],
    ['He suggested that I go.', 'She suggested him to the board.'],
  ),
  rule(
    'suggest-me',
    'You suggest something to someone.',
    `(?<x>\\b(?<v>suggest|suggested)\\s+(?:me|us))(?=\\s+(?:a|an|some|the|any)\\b)`,
    (m) => [m.groups.v],
    [['Can you suggest me a book?', 'Can you suggest a book?']],
    ['Can you suggest a book?'],
  ),
  rule(
    'want-that',
    'Use "want someone to do something".',
    `(?<x>\\b(?<v>want|wants|wanted)\\s+that\\s+(?<s>i|you|he|she|we|they|it)\\s+(?<b>${BASE}|${THIRD}))\\b`,
    (m) => [`${m.groups.v} ${OBJECT[lower(m.groups.s)]} to ${FROM_THIRD.get(lower(m.groups.b)) ?? lower(m.groups.b)}`],
    [
      ['I want that you call me.', 'I want you to call me.'],
      ['I want that he sends it.', 'I want him to send it.'],
    ],
    ['I want that.', 'I wanted that so badly.'],
  ),
  rule(
    'let-to',
    'Drop "to" after "let someone" or "make someone".',
    `(?<=\\b(?:let|lets|make|makes|made)\\s+(?:me|us|him)\\s+)(?<x>to\\s+)(?=${BASE}\\b)(?!to\\s+order\\b)`,
    () => [''],
    [
      ['Let me to explain.', 'Let me explain.'],
      ['It made me to think.', 'It made me think.'],
    ],
    ['Let me explain.', 'He made it to win.'],
  ),
  rule(
    'married-with',
    'Use "married to".',
    `(?<=\\b(?:is|was|are|am|i'm|he's|she's|been|got|get|gets|getting)\\s+married\\s+)(?<x>with)(?=\\s+(?:a|an|my|his|her|him|someone)\\b(?!\\s+(?:\\w+\\s+)?(?:child|kid|kids|children|son|daughter|baby|family|friends|parents|ceremony|party|mortgage|dog|cat)\\b))`,
    () => ['to'],
    [['She is married with a doctor.', 'She is married to a doctor.']],
    ['He is married with two kids.', 'She is married with a child.', 'She is married to a doctor.'],
  ),
  rule(
    'wrong-preposition',
    'This word takes a different preposition.',
    `(?<x>\\b(?:depend(?:s|ed|ing)?\\s+(?:of|from)|responsible\\s+of|proud\\s+(?:from|on|for\\s+(?=you|my|our|him|her|them)\\b)|afraid\\s+from|interested\\s+(?:on|about|for)|in\\s+the\\s+other\\s+hand|in\\s+my\\s+point\\s+of\\s+view|on\\s+the\\s+meantime|by\\s+my\\s+own|thanks\\s+god|different\\s+of|capable\\s+to|the\\s+same\\s+like|according\\s+with))\\b`,
    (m) => {
      const found = lower(m.groups.x).replace(/\s+/g, ' ').trim();
      const fixed = {
        'responsible of': 'responsible for',
        'afraid from': 'afraid of',
        'in the other hand': 'on the other hand',
        'in my point of view': 'from my point of view',
        'on the meantime': 'in the meantime',
        'by my own': 'on my own',
        'thanks god': 'thank God',
        'different of': 'different from',
        'the same like': 'the same as',
        'according with': 'according to',
      }[found];
      if (fixed) return [fixed];
      if (found.startsWith('depend')) return [found.replace(/(?:of|from)$/, 'on')];
      if (found.startsWith('proud')) return ['proud of'];
      if (found.startsWith('interested')) return ['interested in'];
      return null;
    },
    [
      ['It depends of the weather.', 'It depends on the weather.'],
      ['It depends from the budget.', 'It depends on the budget.'],
      ['I am interested on this job.', 'I am interested in this job.'],
      ['In my point of view it works.', 'From my point of view it works.'],
    ],
    ['It depends on the weather.', 'I am proud of you.'],
  ),
  rule(
    'wait-object',
    'You wait for someone or something.',
    `\\b(?<=\\b(?:wait|waiting|waited)\\s+)(?<x>(?=(?:you|me|him|her|us|them|your\\s+(?:reply|answer|response|email|message|feedback))\\b(?!\\s+(?:out|to|can|are|is|have|did|said)\\b)))`,
    () => ['for '],
    [['We are waiting you at the office.', 'We are waiting for you at the office.']],
    ['We are waiting for you.', 'Wait, you did what?', 'We can wait them out.'],
  ),
  rule(
    'arrive-to',
    'You arrive at a place, or in a city or country.',
    `(?<=\\barriv(?:e|es|ed|ing)\\s+)(?<x>to)(?=\\s+(?:the|my|our|your|a)\\s+\\w+)`,
    () => ['at', 'in'],
    [['We arrived to the station.', 'We arrived at the station.']],
    ['We arrived to find it closed.', 'We arrived at the station.'],
  ),
  rule(
    'since-duration',
    'Use "for" with a length of time.',
    `(?<x>\\bsince)(?=\\s+(?:\\d+|two|three|four|five|six|seven|eight|nine|ten|many|several|a\\s+few|a\\s+long\\s+time|long\\s+time)\\b(?:\\s+(?:years|months|weeks|days|hours|minutes)\\b)?)(?=\\s+(?:[\\w]+\\s+(?:years|months|weeks|days|hours|minutes)|a\\s+few\\s+(?:years|months|weeks|days|hours|minutes)|a\\s+long\\s+time|long\\s+time)\\b(?!\\s+(?:ago|before|after|earlier|have|has|had|of|is|are)\\b))`,
    () => ['for'],
    [
      ['He has worked here since five years.', 'He has worked here for five years.'],
      ['I use it since a few months.', 'I use it for a few months.'],
    ],
    ['He left since two years ago it closed.', 'He has worked here since 2019.'],
  ),
  rule(
    'present-continuous-since',
    'Use "have been" for something that started in the past and continues.',
    `(?<=\\b(?:i|you|we|they|he|she|it))(?<x>(?<b>\\s+am|\\s+is|\\s+are|'m|'re|'s)(?<n>\\s+not)?)(?=\\s+${ING}\\b[^.,;!?\\n]{0,40}\\bsince\\s+${SINCE}\\b)`,
    (m) => {
      const subject = lower(m.input.slice(0, m.index).match(/\w+$/)?.[0] ?? '');
      const verb = HAVE[subject];
      return verb ? [` ${verb}${m.groups.n ? ' not' : ''} been`] : null;
    },
    [
      ['I am living here since 2019.', 'I have been living here since 2019.'],
      ['We are working on this since January.', 'We have been working on this since January.'],
      ['I am travelling since January.', 'I have been travelling since January.'],
    ],
    ['I have been living here since 2019.', 'I am leaving, since nobody came.'],
  ),
  rule(
    'present-since',
    'Use "have" plus the past participle for something that started in the past and continues.',
    `(?<=${CLAUSE}(?:i|we|they)\\s+)(?<x>know|live|work|use)(?=\\b[^.,;!?\\n]{0,30}\\bsince\\s+${SINCE}\\b)`,
    (m) => [`have ${participle(lower(m.groups.x))}`],
    [['I know her since 2015.', 'I have known her since 2015.']],
    ['I have known her since 2015.', 'Do I know her since 2015'],
  ),
  rule(
    'past-time-present',
    'Use the past tense with a finished time.',
    `(?<=${START}(?:yesterday|last\\s+(?:week|month|year|night)|(?:\\d+|two|three|a\\s+few)\\s+(?:days|weeks|months|years)\\s+ago),?\\s+(?:i|we|they|you|he|she)\\s+)(?<x>${any(BASES.filter((verb) => past(verb) !== verb && !['remember', 'know', 'think', 'believe', 'hope'].includes(verb)))}|${THIRD})\\b`,
    (m) => {
      const verb = FROM_THIRD.get(lower(m.groups.x)) ?? lower(m.groups.x);
      return past(verb) === m.groups.x ? null : [past(verb)];
    },
    [
      ['Yesterday I go to the market.', 'Yesterday I went to the market.'],
      ['Last week we visit Rotterdam.', 'Last week we visited Rotterdam.'],
    ],
    [
      'Yesterday I went to the market.',
      'Last week we were in Rotterdam.',
      'Ten years ago, I remember people saying this.',
    ],
  ),
  rule(
    'question-order',
    'Questions need "do", "does" or "did".',
    `${START}(?<x>(?<w>how|why|where|what)\\s+(?<s>i|you|we|they|he|she|it|this|that)\\s+(?<v>${BASE}|${THIRD}))(?=\\b(?![^?\\n]*\\b(?:is|are|was|were|do|does|did|can|could|will|would|should|have|has|matters?)\\b)[^.,!?\\n]{0,40}\\?)`,
    (m) => {
      const { w, s, v } = m.groups;
      const singular = /^(?:he|she|it|this|that)$/i.test(s);
      const base = FROM_THIRD.get(lower(v));
      if (singular !== Boolean(base)) return null;
      const rest = m.input.slice(m.index + m.groups.x.length).split('?')[0] ?? '';
      if (/^ha(?:ve|s)$/i.test(v) && HAS_PARTICIPLE.test(rest)) return null;
      if (!readsAsQuestion(w, 'do', ` ${base ?? v}${rest}`)) return null;
      return [`${w} ${singular ? 'does' : 'do'} ${s} ${base ?? v}`];
    },
    [
      ['How it works?', 'How does it work?'],
      ['How you do this in Figma?', 'How do you do this in Figma?'],
    ],
    [
      'What you see is what you get?',
      'How it works',
      'How do you do this?',
      'What you built changed everything?',
      'What you see changed me?',
      "How you see me doesn't match?",
      'What you have built changed everything?',
    ],
    true,
  ),
  rule(
    'question-inversion',
    'Put the helper verb before the subject in a question.',
    `${START}(?<x>(?<w>(?:how(?:\\s+(?:long|often|far|old|much))?|(?<n>how\\s+many\\s+(?!(?:of|do|does|did|more|other|others|are|is|was|were|can|could|will|would|should|have|has)\\b)\\w+)|why|where|what(?:\\s+time)?|who|when(?=\\s+\\w+\\s+(?:am|is|are|was|were)\\s+${ING}(?:\\s+\\w+)?\\s*\\?)))\\s+(?<s>${PERSONAL}|(?:my|your|his|her|our|their)\\s+\\w+)(?:\\s+(?<a>${HELPER})|(?<b>'m|'re)))(?!['\\w])(?=(?![^?\\n]*\\b(?:\\w+n't|is|are|was|were|does|did|can|could|will|would|should|may|might|must|has|had|matters?|means?|makes?|depends?|seem(?:s|ed)|remain(?:s|ed)|happened|scares?|hurts?|smells|sounds|${THIRD})\\b)[^.,;:!?\\n]{0,60}\\?)(?!(?<=\\bhow\\s+many\\b[^?\\n]*)(?!\\s*(?:not\\s+)?\\w*(?:\\s+(?:already|so\\s+far|today|now|here|there|yet|(?:this|last|next|per|every|in|on|at|for|with)\\s+[^?\\n]*))?\\s*\\?))`,
    (m) => {
      const { w, s, a, b } = m.groups;
      const helper = a || (lower(b) === "'m" ? 'am' : 'are');
      const rest = m.input.slice(m.index + m.groups.x.length).split('?')[0] ?? '';
      if (!readsAsQuestion(w, helper, rest)) return null;
      return [`${w} ${lower(helper)} ${lower(s) === 'i' ? 'I' : s}`];
    },
    [
      ['What you are doing?', 'What are you doing?'],
      ['Where I can find it?', 'Where can I find it?'],
      ["Why you're so late?", 'Why are you so late?'],
      ['How long you have been here?', 'How long have you been here?'],
      ['What your brother is doing?', 'What is your brother doing?'],
      ['Who you are?', 'Who are you?'],
      ['What you will do tomorrow?', 'What will you do tomorrow?'],
      ["Why i can't log in?", "Why can't I log in?"],
      ['Why you did not come?', 'Why did you not come?'],
      ['When you are coming?', 'When are you coming?'],
      ['What you have done wrong?', 'What have you done wrong?'],
      ['How many books you have read this year?', 'How many books have you read this year?'],
    ],
    [
      'What are you doing?',
      'What you are doing is wrong?',
      'What you are doing matters.',
      'You know what you are doing?',
      'What you will need: two eggs?',
      'What your team can do is unclear?',
      'Where you have a choice, take it?',
      'When you are free?',
      'How many of you are coming?',
      'How many of your friends can swim?',
      'How many do you have left?',
      'How many people you have met like jazz?',
      'What you are doing works?',
      "What you're doing isn't safe?",
      'What you are doing actually worked?',
      'What you are doing in Boston stinks?',
      'Who you are now changed everything?',
      'Why you are doing this baffled me?',
    ],
    true,
  ),
  rule(
    'perfect-past-time',
    'Use the simple past with a finished time.',
    `(?<=${CLAUSE}(?:i|we|they|you|he|she|it))(?<x>(?:'ve|\\s+(?:have|has))\\s+(?<v>been|${PARTICIPLE}|(?!${PAST_LOOKALIKE}\\b)\\w{2,}ed))(?=(?<o>${PLAIN_OBJECT})\\s+(?<!\\b(?:the|this|that|these|my|your|our|their|about|like|over|in|during|for|within|since|until|till|from|by|of|than|before|after)\\s+)(?<t>yesterday(?:\\s+(?:morning|afternoon|evening))?|last\\s+(?:week|weekend|month|year|night|summer|winter|${WEEKDAY})|(?:\\d+|two|three|four|five|six|a\\s+few)\\s+(?:minutes|hours|days|weeks|months|years)\\s+ago)(?:\\s*[.,!?;:)]|\\s*$|\\s+(?:and|but|because|so|when|at|in|with)\\b))`,
    (m) => {
      const verb = lower(m.groups.v);
      if (timeIsObject(verb, m.groups.o, m.groups.t)) return null;
      const subject = lower(m.input.slice(0, m.index).match(/\w+$/)?.[0] ?? '');
      if (verb === 'been' && /^\s+to\b/i.test(m.input.slice(m.index + m.groups.x.length))) return [' went'];
      if (verb === 'been') return [HAVE[subject] === 'has' || subject === 'i' ? ' was' : ' were'];
      return [
        ` ${DISTINCT_PARTICIPLE.get(verb) ?? { gotten: 'got', shown: 'showed', run: 'ran', come: 'came', become: 'became' }[verb] ?? verb}`,
      ];
    },
    [
      ['I have seen him yesterday.', 'I saw him yesterday.'],
      ["We've sent the invoice last week.", 'We sent the invoice last week.'],
      ['She has finished the report two days ago.', 'She finished the report two days ago.'],
      ['I have been there last year.', 'I was there last year.'],
      ['They have come home last night.', 'They came home last night.'],
      ['I have lost everything last night.', 'I lost everything last night.'],
      ['I have been to Paris last year.', 'I went to Paris last year.'],
      ['I have sent her a letter yesterday.', 'I sent her a letter yesterday.'],
    ],
    [
      'I saw him yesterday.',
      'I have finished the report you sent yesterday.',
      'I have read what he wrote yesterday.',
      'I have read the book you lent me last week.',
      'I have read the book Tom lent me last week.',
      'I have heard it rang yesterday.',
      'I have thought about last night.',
      'I have been replaying last night in my head.',
      'I have relived yesterday.',
      'I have enjoyed everything except last night.',
      'I have liked the whole trip besides last night.',
      'I have tried to forget last night.',
      'We have written off last year.',
      'I have read an article about last year.',
      'We have enjoyed our last night.',
      'I have heard the temperatures fell last night.',
      'We have fixed the bug reported last week.',
      'I have worked here for the last year.',
      'I have worked here the last year.',
      "I have read yesterday's news.",
      'I have finished the report from yesterday.',
      'I have been here since last week.',
      'I have needed it since two years ago.',
    ],
    true,
  ),
  rule(
    'enjoy-to',
    'Use the -ing form after this verb.',
    `(?<=${CLAUSE}(?:${PERSONAL}|(?:my|your|his|her|our|their|the)\\s+\\w+|people|children|everyone)\\s+(?:(?:really|always|also|often|usually|both|all|would|will|don't|doesn't|didn't|do\\s+not|does\\s+not|did\\s+not)\\s+)?(?:enjoy|enjoys|enjoyed|dislike|dislikes|disliked|avoid|avoids|avoided|(?:don't|doesn't|wouldn't)\\s+mind)\\s+)(?<x>to\\s+(?<v>${BASE}))\\b(?!-)`,
    (m) => [ing(lower(m.groups.v))],
    [
      ['They enjoy to swim.', 'They enjoy swimming.'],
      ['My sister enjoys to read at night.', 'My sister enjoys reading at night.'],
      ['I avoid to call him.', 'I avoid calling him.'],
      ["I don't mind to wait.", "I don't mind waiting."],
      ['I enjoy to stop there.', 'I enjoy stopping there.'],
    ],
    [
      'They enjoy swimming.',
      'It is music I enjoy to sleep.',
      "I can't help to move the sofa.",
      'What should I avoid to save money?',
    ],
  ),
  rule(
    'in-weekday',
    'Use "on" with a day of the week.',
    `(?:${CLAUSE}|(?<=\\b(?:${PLANNED}(?:\\s+(?:is|are|was|were|will\\s+be))?|meet|met|see\\s+(?:you|him|her|them)|saw\\s+(?:you|him|her|them)|talk|speak|arrive|arrives|arrived|leave|leaves|left|starts?|started|begins?|opens?|closes?|works?|worked)\\s+))(?<x>\\bin)(?=\\s+${WEEKDAY}s?(?:\\s+(?:morning|afternoon|evening|night)s?)?(?:\\s*[.,!?;:)]|\\s*$|\\s+(?:and|but|because|at|with|we|i|you|he|she|they|it|to|for)\\b))`,
    () => ['on'],
    [
      ['We have a meeting in Monday.', 'We have a meeting on Monday.'],
      ['In Friday we eat out.', 'On Friday we eat out.'],
      ['See you in Friday.', 'See you on Friday.'],
      ['The deadline is in Wednesday.', 'The deadline is on Wednesday.'],
      ['The shop opens in Saturday morning.', 'The shop opens on Saturday morning.'],
    ],
    [
      'We have a meeting on Monday.',
      "It came up in Monday's meeting.",
      'We sat in Friday traffic.',
      'She will be in Monday.',
      'I will check in Monday.',
      'Please turn it in Friday.',
      'He taught in Sunday school.',
      'A storm rolled in Saturday night.',
      'Fans tuned in Sunday.',
    ],
  ),
  rule(
    'profession-article',
    'Add "a" or "an" before a job title.',
    `\\b(?<=\\b(?:i\\s+am|i'm|he\\s+is|he's|she\\s+is|she's|i\\s+was|he\\s+was|she\\s+was|work(?:s|ed|ing)?\\s+as|became)\\s+)(?<x>(?=(?<n>${ROLE})\\b(?!\\s*(?:-|of\\b|at\\s+heart|and\\s+\\w+\\s+of|for\\s+life|\\w+er\\b))))`,
    (m) =>
      /\s+\p{Lu}/u.test(m.input.slice(m.index + m.groups.n.length).match(/^\s+\S/)?.[0] ?? '')
        ? null
        : [`${article(m.groups.n)} `],
    [
      ['She is engineer at a startup.', 'She is an engineer at a startup.'],
      ['I work as graphic designer.', 'I work as a graphic designer.'],
    ],
    ['She is an engineer.', 'She is director of sales.', 'He is designer Jan Smit.'],
  ),
  rule(
    'missing-article-object',
    'Add "a" or "an" before this noun.',
    `\\b(?<=${CLAUSE}(?:i|we|you|they)\\s+(?:bought|have|need|want|got)\\s+)(?<x>(?=(?<n>${OWNED})\\b(?=\\s*[.,!?]|\\s*$|\\s+(?:about|for|at|in|on|tomorrow|today|yesterday|with|and|but|that)\\b)))`,
    (m) => [`${article(m.groups.n)} `],
    [
      ['I bought car yesterday.', 'I bought a car yesterday.'],
      ['I have meeting at three.', 'I have a meeting at three.'],
    ],
    ['I need car insurance.', 'I have a meeting.'],
  ),
  rule(
    'double-subject-person',
    'The subject appears twice.',
    `${START}(?:my|our|his|her|your)\\s+${PERSON}(?<x>\\s+(?:he|she))(?=\\s+(?:is|was|has|will|can|works|lives|said|told|wants|likes)\\b)`,
    () => [''],
    [['My brother he is visiting us.', 'My brother is visiting us.']],
    ['My brother is visiting us.', 'My friend, he is late.'],
  ),
  rule(
    'double-subject-it',
    'The subject appears twice.',
    `${START}(?:the|my|our|this)\\s+(?:company|team|project|app|website|product|weather|phone|computer)(?<x>\\s+it)(?=\\s+is\\s+(?:very|so|too|really|growing|getting|becoming)\\b)`,
    () => [''],
    [['The company it is growing fast.', 'The company is growing fast.']],
    ['The company it is today would not exist.', 'The app it is running on crashed.'],
  ),
  rule(
    'your-youre',
    'Use "you\'re" for "you are".',
    `(?<x>\\byour)(?=\\s+(?:welcome(?=\\s*[.,!]|\\s*$|\\s+(?:to\\s+${BASE}|here|anytime)\\b)|going\\s+to\\b|gonna\\b|not\\b(?!-)|trying\\s+to\\b|the\\s+best\\b|absolutely\\b))`,
    () => ["you're"],
    [
      ['Your welcome to join us.', "You're welcome to join us."],
      ['Your going to love it.', "You're going to love it."],
    ],
    ['Your welcome email went out.', 'Your so-called friend left.', 'Your not-so-secret plan.'],
  ),
  rule(
    'id-would',
    'Use an apostrophe in "I\'d".',
    `(?<=(?:^|[.!?,;:]\\s+|\\b(?:and|but|so|because|if|then|think|said|yes|well)\\s+)["“(]?)(?:(?<!\\band\\s+["“(]?)|(?<=${TOLD_BEFORE_AND})|(?=id\\s+${ID_ADVERB}${ID_AFTER_AND}\\b))(?<x>id\\s+${ID_ADVERB}(?:${ID_LIKE}|${ID_WOULD}|${any(ALSO_NOUN)}(?=\\s+(?:it|them|him|her|you|the|an?|my|your|our|their)\\b)|(?!let\\b)${PARTICIPLE}(?=\\s+(?:it|them|him|her|you|me|us)\\b))\\b)`,
    (m) => (m.groups.x.startsWith('ID') ? null : [`I'd${m.groups.x.slice(2)}`]),
    [
      ['Id like that.', "I'd like that."],
      ['Yes, id love to come.', "Yes, I'd love to come."],
      ['Yes, id go.', "Yes, I'd go."],
      ['Id been there before.', "I'd been there before."],
      ['Id already forgotten it.', "I'd already forgotten it."],
      ['Id written it.', "I'd written it."],
      ['Id given you the answer.', "I'd given you the answer."],
      ['Id already taken it.', "I'd already taken it."],
      ['Id sent it.', "I'd sent it."],
      ['Id better go.', "I'd better go."],
      ['Id heard about it.', "I'd heard about it."],
      ['Id check the file first.', "I'd check the file first."],
      ['I am tired and id love to rest.', "I am tired and I'd love to rest."],
      ['I was tired and id have to leave.', "I was tired and I'd have to leave."],
      ['I looked at it and id need more time.', "I looked at it and I'd need more time."],
      ['Id like the blue one.', "I'd like the blue one."],
      ['Id let us down.', "I'd let us down."],
      ['I think id really prefer Monday.', "I think I'd really prefer Monday."],
    ],
    [
      'Id numbers are private.',
      'Both name and id need to be unique.',
      'The name and id have to match.',
      'In this table, id need not be unique.',
      'For example, id rather than name is the key.',
      'Here, id better describes the row.',
      'If id known, use it.',
      'Id seen in the log.',
      'In this case, id put in the header wins.',
      'In this query, id like the others is indexed.',
      'In short, id let us join the tables.',
      'I checked that name and id have to match.',
      'We know the name and id need to be unique.',
      'It is the name and id have to match.',
      'It is unique and id have to match.',
      'We store it and id have to match.',
      'Use the name and id rather than the email.',
      'Id check failed again.',
      'Id sent to the server.',
      'If id given, use it.',
      'The id sent it to the wrong page.',
      'ID need not be unique.',
      'If id changes, reload.',
      'The user id like this one is short.',
      "Select it where a = 1 and id like '%x'.",
      'If id is empty, stop.',
      "I'd like that.",
    ],
    true,
  ),
  rule(
    'lets',
    'Use "let\'s" for "let us".',
    `(?<=^[-*•"“(]?[ \\t]*|[.!?]["”)]?\\s+|\\b(?:so|ok|okay|now),?\\s+)(?<x>lets)(?=\\s+(?:not\\s+)?${any(set('go do see take make get start try meet talk discuss schedule plan call check fix have be say use keep move wait look focus continue build add'))}\\b(?!\\s+of\\b))`,
    () => ["let's"],
    [
      ['Lets go to the park.', "Let's go to the park."],
      ['Ok lets try it.', "Ok let's try it."],
    ],
    ['It lets go of the handle.', 'She lets me go.', 'This lets users try it.'],
  ),
  rule(
    'whos-whose',
    'Use "whose" for possession.',
    `(?<x>\\bwho's)(?=\\s+(?:bag|phone|idea|car|house|turn|fault|job|book|desk|laptop|account|responsibility|name|project|problem)\\b)`,
    () => ['whose'],
    [["Who's bag is this?", 'Whose bag is this?']],
    ["Who's responsible for the bag?", "Who's there?"],
  ),
  rule(
    'whose-whos',
    'Use "who\'s" for "who is".',
    `(?<x>\\bwhose)(?=\\s+(?:going\\s+to|coming|there|the|been|responsible)\\b)`,
    () => ["who's"],
    [['Whose going to help?', "Who's going to help?"]],
    ['Whose bag is this?'],
  ),
  rule(
    'advice-advise',
    '"Advise" is the verb.',
    `(?<=\\b(?:please|would|can|could|should|will|must|may|you|to|i|we)\\s+)(?<x>advice)(?=\\s+(?:me|us|him|them)\\b(?!\\s+(?:gave|got|gives)\\b))`,
    () => ['advise'],
    [
      ['Please advice me on this.', 'Please advise me on this.'],
      ['Can you advice us on the pricing?', 'Can you advise us on the pricing?'],
    ],
    ['He gave the advice you asked for.', 'Please advise me.'],
  ),
  rule(
    'advise-advice',
    '"Advice" is the noun.',
    `(?<=\\b(?:an|some|any|your|my|the|good|great|bad|of|this|for)\\s+)(?<x>advise)\\b`,
    () => ['advice'],
    [['Thanks for the advise.', 'Thanks for the advice.']],
    ['Please advise.', 'I advise you to go.'],
  ),
  rule(
    'effects-affects',
    '"Affects" is the verb.',
    `(?<=\\b(?:feature|change|update|bug|issue|problem|it|this|that|which|also|directly|only)\\s+)(?<x>effects)(?=\\s+(?:all|every|everyone|our|your|my|their|his|her|us|me|you|them|the|many|how)\\b)`,
    () => ['affects'],
    [['The new feature effects all users.', 'The new feature affects all users.']],
    ['The effects of this are clear.', 'It affects us.'],
  ),
  rule(
    'loose-lose',
    '"Lose" is the verb.',
    `(?<=\\b(?:will|to|can|could|might|would|don't|didn't|not|never|may|i|you|we|they)\\s+)(?<x>loose)(?=\\s+(?:my|your|our|his|her|their|the|it|a|money|weight|time|data|track|customers|everything)\\b)`,
    () => ['lose'],
    [['I will loose my keys.', 'I will lose my keys.']],
    ['Set them loose.', 'It is too loose.'],
  ),
  rule(
    'use-to-accustomed',
    'Use "used to".',
    `(?<=\\b(?:i'm|i\\s+am|we're|we\\s+are|you're|they're|get|got|getting)\\s+(?:not\\s+)?)(?<x>use)(?=\\s+to\\s+(?:it|this|that|the|working|\\w+ing)\\b)`,
    () => ['used'],
    [["I'm use to it.", "I'm used to it."]],
    ['I use it to cook.', "I'm used to it."],
  ),
  rule(
    'you-your',
    'Did you mean "your"?',
    `(?:(?<=\\b(?:thanks|thank\\s+you)\\s+(?:so\\s+much\\s+)?for\\s+)(?<x>you)(?=\\s+(?:help|time|support|feedback|reply|email|message|patience|understanding|attention|interest|work|quick)\\b)|(?<=\\b(?:in|on|about|with|of)\\s+)(?<y>you)(?=\\s+(?:website|account|company|team|profile|project|order)\\b${AFTER_NOUN}))`,
    () => ['your'],
    [
      ['Thanks for you help.', 'Thanks for your help.'],
      ['I looked at the prices on you website.', 'I looked at the prices on your website.'],
    ],
    ['Thanks for your help.', 'I count on you project managers.'],
  ),
  rule(
    'there-own',
    'Use "their" for possession.',
    `(?<x>\\b(?:there|they're))(?=\\s+own\\b)`,
    () => ['their'],
    [['They have there own style.', 'They have their own style.']],
    ['They have their own style.'],
  ),
  rule(
    'its-own',
    'Use "its" for possession.',
    `(?<x>\\bit's)(?=\\s+own\\b)`,
    () => ['its'],
    [["It has it's own room.", 'It has its own room.']],
    ['It has its own room.'],
  ),
  rule(
    'to-too',
    'Use "too" for "more than wanted".',
    `(?<=\\b(?:is|was|are|were|it's|way|far|been|be|not|i'm|you're|that's)\\s+)(?<x>to)(?=\\s+(?:late|expensive|big|small|much|(?<!\\bbeen\\s+to\\s+)many|easy|old|young|difficult|complicated|high|low|hard)\\b(?!-))`,
    () => ['too'],
    [
      ['It is to expensive.', 'It is too expensive.'],
      ['You are way to late.', 'You are way too late.'],
    ],
    ['It is too expensive.', 'It is to be expected.', 'I have been to many places.'],
  ),
  rule(
    'everyday-adverb',
    'Use "every day" for "each day".',
    `(?<!\\b(?:the|an|my|your|our|his|her|their|of|for)\\s+)(?<x>\\beveryday)(?=\\s*[.,!?]|\\s*$)`,
    () => ['every day'],
    [['I walk there everyday.', 'I walk there every day.']],
    ['These are everyday things.', 'I walk every day.'],
  ),
  rule(
    'between-you-and-i',
    'Use "me" after a preposition.',
    `(?<=\\bbetween\\s+(?:you|him|her|them)\\s+and\\s+)(?<x>i)\\b(?!')`,
    () => ['me'],
    [['Between you and I, it is bad.', 'Between you and me, it is bad.']],
    ['You and I agree.', 'Between you and me.'],
    true,
  ),
  rule(
    'me-and-subject',
    'Use subject pronouns before the verb.',
    `${START}(?<x>me\\s+and\\s+(?<o>him|her|them|my\\s+${PERSON}))(?=\\s+(?:are|were|was|went|have|had|will|would|can|got|did|do|both|started|made|worked|want|decided|need)\\b)`,
    (m) => [`${SUBJECT[lower(m.groups.o)] ?? m.groups.o} and I`],
    [
      ['Me and him went home.', 'He and I went home.'],
      ['Me and my brother are here.', 'My brother and I are here.'],
    ],
    ['He and I went home.', 'It was me and him.'],
    true,
  ),
  rule(
    'interesting-interested',
    'You are interested; the thing is interesting.',
    `(?<=\\b(?:i\\s+am|i'm|we\\s+are|we're|they\\s+are|they're|you\\s+are|you're)\\s+(?:very\\s+|really\\s+|not\\s+)?)(?<x>interesting|boring|exciting)(?=\\s+(?:in|of|about|to)\\s+(?!(?:me|us|him|her|them|people)\\b))`,
    (m) => pick({ interesting: 'interested', boring: 'bored', exciting: 'excited' }, m.groups.x),
    [['I am interesting in the position.', 'I am interested in the position.']],
    ['It is interesting in many ways.', 'I am interested in it.', 'They are interesting to me.'],
  ),
  rule(
    'open-close-device',
    'Use "turn on" or "turn off" for lights and devices.',
    `(?<x>\\b(?<v>open|opened|close|closed)(?=\\s+(?:the|your|my)\\s+(?:light|lights|tv|television|radio|air\\s+conditioner|ac)\\b))`,
    (m) => pick({ open: 'turn on', opened: 'turned on', close: 'turn off', closed: 'turned off' }, m.groups.v),
    [['Please open the lights.', 'Please turn on the lights.']],
    ['Open the door.', 'Turn on the lights.'],
  ),
  rule(
    'make-photo',
    'Use "take" with photos and "do" with sports or homework.',
    `(?<x>\\b(?<v>make|makes|made|making)(?=\\s+(?:a\\s+|some\\s+|my\\s+|the\\s+)?(?<n>photo|photos|picture\\s+of|homework|sport|sports)\\b(?!\\s+(?:album|book|editor|gallery|assignment|app|frame|copy)\\b)))`,
    (m) => [
      (/^(?:photo|picture)/i.test(m.groups.n)
        ? { make: 'take', makes: 'takes', made: 'took', making: 'taking' }
        : { make: 'do', makes: 'does', made: 'did', making: 'doing' })[lower(m.groups.v)],
    ],
    [
      ['Can you make a photo?', 'Can you take a photo?'],
      ['I made my homework.', 'I did my homework.'],
    ],
    ['Can you take a photo?', 'I made a photo album.'],
  ),
  rule(
    'call-this',
    'Use "what" to ask for a name.',
    `(?<x>\\bhow(?=\\s+(?:do\\s+you\\s+call\\s+(?:this|that|it|these)|is\\s+(?:it|this|that)\\s+called)\\b))`,
    () => ['what'],
    [
      ['How do you call this?', 'What do you call this?'],
      ['How is it called?', 'What is it called?'],
    ],
    ['What do you call this?', 'How do you call an API?'],
  ),
  rule(
    'how-look-like',
    'Use "what ... look like" or "how ... look".',
    `${START}(?<x>how)(?=\\s+(?:do|does|did|will|would)\\s+(?:\\w+\\s+){1,3}look\\s+like\\s*[?.])`,
    () => ['what'],
    [['How does it look like?', 'What does it look like?']],
    ['What does it look like?', 'How does it look?'],
  ),
  rule(
    'age-have',
    'Use "I am ... years old".',
    `(?<x>\\b(?<s>i|we|he|she|they)\\s+(?:have|has|had)\\s+(?<n>\\d{1,2})\\s+years(?:\\s+old)?)(?=\\s*[.!]|\\s*$)`,
    (m) => [
      `${m.groups.s} ${{ i: 'am', he: 'is', she: 'is', we: 'are', they: 'are' }[lower(m.groups.s)]} ${m.groups.n} years old`,
    ],
    [['I have 25 years.', 'I am 25 years old.']],
    ['I have 25 years of experience.', 'I am 25 years old.'],
  ),
  rule(
    'learn-me',
    'Use "teach" when someone gives a lesson.',
    `(?<x>\\b(?<v>learn|learned|learns)(?=\\s+(?:me|us|him|them)\\s+(?:how|to|about|a\\s+lot)\\b))`,
    (m) => pick({ learn: 'teach', learned: 'taught', learns: 'teaches' }, m.groups.v),
    [['She learned me how to cook.', 'She taught me how to cook.']],
    ['She taught me how.', 'I learned how to cook.'],
  ),
  rule(
    'borrow-me',
    'Use "lend" when you give something.',
    `(?<x>\\bborrow)(?=\\s+(?:me|us)\\s+(?:your|the|a|some|\\d+)\\b)`,
    () => ['lend'],
    [['Can you borrow me your pen?', 'Can you lend me your pen?']],
    ['Can I borrow your pen?'],
  ),
  rule(
    'contact-with',
    'You contact someone, without "with".',
    `(?<=\\b(?:please|can|to|you|will)\\s+contact)(?<x>\\s+with)(?=\\s+(?:me|us|him|her|them)\\b)`,
    () => [''],
    [['Please contact with us.', 'Please contact us.']],
    ['Stay in contact with us.', 'Please contact us.'],
  ),
  rule(
    'enter-to',
    'You enter a place, without "to".',
    `(?<=\\benter(?:s|ed)?)(?<x>\\s+(?:to|into))(?=\\s+the\\s+(?:room|building|house|website|site|app|office|store|shop|meeting)\\b)`,
    () => [''],
    [['He entered to the room.', 'He entered the room.']],
    ['Press Enter to save.', 'He entered the room.'],
  ),
  rule(
    'please-to',
    'Drop "to" after "please".',
    `${START}please\\s+(?<x>to\\s+)(?=${BASE}\\b)`,
    () => [''],
    [['Please to send the file.', 'Please send the file.']],
    ['Pleased to meet you.', 'Please send the file.'],
  ),
  rule(
    'i-let-you-know',
    'Use "I\'ll let you know" for a promise.',
    `${START}(?<x>i)(?=\\s+let\\s+you\\s+know\\s*(?:[.!]|$|(?:when|if|as\\s+soon|tomorrow|soon|later)\\b))`,
    () => ["I'll"],
    [['I let you know tomorrow.', "I'll let you know tomorrow."]],
    ['I let you know already.', "I'll let you know."],
  ),
  rule(
    'when-will',
    'Use the present tense after "when", "after" or "until" for the future.',
    `(?<=\\bwill\\b(?:\\s+${TIMED}${TIMED_OBJECT}\\s+when|[^.?!,;\\n]{0,50}\\b(?:as\\s+soon\\s+as|after|before|until))\\s+(?<s>i|you|we|they|he|she|it)\\s+)(?<x>will\\s+(?<v>${BASE}|be))\\b(?=\\s*[.!]|\\s*$|\\s+(?:there|here|home|back|ready|it|at|in|to|from)\\b)`,
    (m) => {
      const subject = lower(m.input.slice(0, m.index).trim().match(/\w+$/)?.[0] ?? '');
      const verb = lower(m.groups.v);
      if (verb === 'be') return [{ i: 'am', he: 'is', she: 'is', it: 'is' }[subject] ?? 'are'];
      return [HAVE[subject] === 'has' ? third(verb) : verb];
    },
    [
      ['I will call you when I will arrive.', 'I will call you when I arrive.'],
      ['We will start as soon as he will come.', 'We will start as soon as he comes.'],
      ['I will send you the file when it will be ready.', 'I will send you the file when it is ready.'],
      ['I will reply to your email when I will be back.', 'I will reply to your email when I am back.'],
    ],
    [
      'I will call you when I arrive.',
      'I will ask when he will.',
      'I will ask when he will arrive.',
      'I will find out when they will arrive.',
      'We will see when he will come.',
      'I will let you know when it will be ready.',
      'I will go ask them when they will arrive.',
      'I will call you to find out when he will arrive.',
      'I will call the office and ask when they will arrive.',
      'I will send you the date when it will be ready.',
      'I will come on the day when she will arrive.',
    ],
  ),
  rule(
    'embedded-question',
    'Use normal word order inside a sentence.',
    `(?<=\\b(?:asked|tell|told|know|knows|understand|wonder)\\s+(?:me\\s+|us\\s+)?)(?<x>(?<w>what|where|how|why|when)\\s+(?<a>do|does|is|are)\\s+(?<s>i|you|he|she|it|we|they)(?:\\s+(?<v>${BASE}))?)(?=\\s*[.]|\\s*$)`,
    (m) => {
      const { w, a, s, v } = m.groups;
      if (/^(?:is|are)$/i.test(a)) return v ? null : [`${w} ${s} ${a}`];
      if (!v) return null;
      return [`${w} ${s} ${lower(a) === 'does' ? third(lower(v)) : v}`];
    },
    [
      ['He asked me what do I want.', 'He asked me what I want.'],
      ['I know where is it.', 'I know where it is.'],
    ],
    ['He asked, "What do I want?"', 'I know where it is.', 'You know what is it?'],
    true,
  ),
];

const NO_GROUPS: Groups = { x: '', a: '', b: '', d: '', n: '', o: '', s: '', t: '', v: '', w: '' };

const capitalize = (value: string): string => value.replace(/\p{L}/u, (letter) => letter.toUpperCase());
const startsUpper = (value: string): boolean => /^\s*\p{Lu}/u.test(value) && !/^\s*I\b/.test(value);

export type RuleEdit = { id: string; message: string; strict: boolean; start: number; end: number; fixes: string[] };

function toEdit({ id, message, strict, fix }: Rule, match: RegExpExecArray, text: string): RuleEdit | null {
  const range = match.indices?.groups?.x ?? match.indices?.groups?.y;
  if (!range) return null;
  const [start, matchEnd] = range;
  const original = text.slice(start, matchEnd);
  const groups = { ...NO_GROUPS, ...match.groups, x: original };
  const values = (fix({ groups, index: start, input: text }) ?? []).filter((value) => value !== undefined);
  let end = matchEnd;
  let fixes = values.map((value) => (startsUpper(original) ? capitalize(value) : value));
  const next = /^\s*[\p{L}\p{N}'-]+/u.exec(text.slice(end))?.[0];
  const inserts = original === '';
  const dropsCapital = startsUpper(original) && fixes.some((value) => value === '');
  if (next !== undefined && (inserts || dropsCapital)) {
    end += next.length;
    fixes = fixes.map((value) => (dropsCapital ? capitalize(value + next.trimStart()) : value + next));
  }
  fixes = fixes.filter((value) => value !== text.slice(start, end));
  return fixes.length > 0 ? { id, message, strict, start, end, fixes } : null;
}

export function checkRules(input: string): RuleEdit[] {
  const text = input.replaceAll('’', "'").replaceAll('\u00a0', ' ');
  const curly = input.includes('’');
  const found = RULES.flatMap((item) =>
    [...text.matchAll(item.pattern)].map((match) => toEdit(item, match, text)).filter((edit) => edit !== null),
  );
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: RuleEdit[] = [];
  for (const edit of found) {
    if (edit.start < (kept.at(-1)?.end ?? 0)) continue;
    kept.push(curly ? { ...edit, fixes: edit.fixes.map((value) => value.replaceAll("'", '’')) } : edit);
  }
  return kept;
}
