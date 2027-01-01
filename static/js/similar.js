// Wrong answers that are close in meaning to the right one. No DOM in here.
import { GROUPS_NL } from './similar-nl.js';
import { shuffle } from './text.js';

// One group per line, meanings split by " | ". Course meanings are written exactly as in content/*.txt;
// the others are there only as wrong answers. Never group two meanings that could both be right for one
// Italian word. A word may be in several groups: its wrong answers come from all of them.
const GROUPS_EN = `
good morning, good day | good evening | good night | goodbye | see you tomorrow
hi, bye | thank you, thanks | please | sorry, excuse me | nice to meet you
you're welcome | thank you, thanks | sorry, excuse me | nice to meet you
yes | no | maybe | never
name | surname | age | address
friend (male) | friend (female) | brother | sister
Italian | French | Spanish | German
coffee, espresso | cappuccino | tea | milk | hot chocolate
water | juice | wine | beer | milk
croissant | sandwich, roll | dessert, cake | bread
sugar | salt | pepper | flour
bill, check | menu | tip | receipt
hot | cold | warm | cool
one | two | three | four
five | six | seven | eight
six | seven | nine | ten
twenty | twelve | thirty | ten
one hundred | one thousand | ten | twenty
year | month | week | day
hunger | thirst | tiredness | fear
family | parents | relatives | friends
mother | father | grandmother | grandfather | aunt
brother | sister | son | daughter | cousin
husband | wife | son | daughter
child, little boy | adult | little girl | teenager
dog | cat | horse | bird
morning | afternoon | evening | night
today | tomorrow | yesterday | tonight
always | never | often | sometimes
to work | to study | to read | to write
to eat | to drink | to sleep | to cook
breakfast | lunch | dinner | snack
bread | pasta | rice | cheese
meat | fish | chicken | ham
vegetables | fruit | salad | tomato
waiter | cook | customer | barista
good, tasty | bad | sweet | salty
table | chair | bed | wardrobe
house, home | flat | garden | building
room, bedroom | kitchen | bathroom | living room
door | window | key | wall
big, large | small, little | tall | short
new | old | young | modern
road, street | square | bridge | corner
station | airport | bus stop | port
train | bus | car | plane | bicycle
ticket | passport | suitcase | timetable
church | hotel | museum | castle
to the right, on the right | to the left, on the left | straight on, straight ahead | behind
near, close | far | opposite | behind
music | dance | theatre | painting
film, movie | book | play | song
football, soccer | tennis | swimming | basketball
gym | swimming pool | stadium | park
sea | mountain | lake | river | beach
to cook | to swim | to dance | to sing
to listen | to play | to sing | to watch
to travel | to swim | to walk | to drive
free time | weekend | holiday, vacation | working day
shop, store | market | supermarket | bakery
price | money | discount | receipt
bag | wallet | belt | umbrella
shirt | trousers, pants | shoes | dress, suit | jacket
to buy | to pay | to sell | to spend
open | closed | full | empty
expensive, dear | cheap | free of charge | on sale
last week | next year | last month | next week
ago | already | just, only just | still
letter | newspaper | postcard | magazine
to see | to hear | to listen | to touch
to find | to lose, to miss | to look for | to hide
trip, journey | holiday, vacation | flight | excursion
to leave, to depart | to arrive | to return, to come back | to stay, to remain | to go out
delay | departure | arrival | stopover
summer | winter | spring | autumn, fall
to get up | to wake up | to fall asleep | to get dressed | to wash oneself
to have fun, to enjoy oneself | to get bored | to relax | to get angry
to feel | to seem | to see | to touch
shower | bath | sink | mirror
alarm clock | watch | lamp | calendar
early, soon | late | now | on time
tired | hungry | bored | ill, sick
usually | always | rarely | sometimes
weather, time | climate | season | hour
sun | rain | snow | wind | cloud
umbrella | raincoat | hat | scarf
to rain | to snow | to be sunny | to be windy
outside | inside | above | below
sky | moon | star | sun
recipe | ingredient | menu | dish
egg | butter | oil | cheese
onion | garlic | tomato | carrot
pot, saucepan | oven | pan | plate
to cut | to add | to stir, to mix | to taste | to peel
gift, present | card | surprise | flower
party, holiday | wedding | birthday | dinner
message | news, piece of news | phone call | letter
to give | to send | to lend | to receive
to say, to tell | to ask | to answer, to reply | to shout
to give as a gift | to lend | to buy | to sell
to invite | to greet | to visit | to thank
kind | happy, glad | sad | rude
childhood | youth | old age | adulthood
school | university | nursery | library
primary school teacher | pupil | headmaster | professor
game | toy | match | prize
classmate, companion | teacher | neighbour | cousin
memory | dream | thought | wish
garden | park | balcony | field
to cry | to laugh | to smile | to shout
to run | to walk | to jump | to swim
as a child | as an adult | as a student | as a parent
every day | every week | all day | every year
once, one time | twice | many times | every time
doctor | nurse | dentist | pharmacist
head | throat | belly, tummy | back | neck
arm | leg | hand | foot
fever | cough | cold (illness) | headache
pharmacy | hospital | doctor's surgery | clinic
medicine | prescription | bandage | injection
ill, sick | healthy | tired | injured
to rest | to sleep | to get better | to breathe
future | past | present day | destiny
plan, project | dream | goal, objective | promise
degree | exam | school diploma | course
to get married | to get engaged | to get divorced | to have a baby
to move (house) | to travel | to settle down | to rent
to become | to change | to remain | to grow
to hope | to believe | to wish | to fear
next year | last year | next month | this year
soon, shortly | immediately, right away | later | a little while ago
maybe, perhaps | certainly | never | surely
sure, safe | doubtful | dangerous | possible
city, town | village, country | countryside | suburb
traffic | noise | pollution | crowd
air | earth | fire | water
rent | mortgage | deposit | bill, check
quiet, calm | noisy | crowded | lively
dangerous | safe | risky | harmless
comfortable, convenient | uncomfortable | elegant | spacious
fast | slow | early | late
better, best | worse, worst | bigger, biggest | smaller, smallest
while | before | as soon as | until
suddenly | slowly | gradually | immediately
accident | injury | breakdown | fine
to happen | to change | to begin | to end
to notice, to realise | to forget | to ignore | to remember
to fall | to slip | to jump | to climb
to break | to repair, to fix | to bend | to throw away
to escape, to run away | to hide | to chase | to follow
scared, frightened | angry | surprised | sad
fear | anger | joy | sadness
to tell (a story) | to write | to invent | to listen
plot | character (in a story) | ending | title
finally, lastly | firstly | then | meanwhile
luckily, fortunately | unfortunately | strangely | hopefully
advice, tip | order | request | warning
problem | solution | question | difficulty
choice | decision | option | change
doubt | certainty | suspicion | question
to decide | to choose | to hesitate | to doubt
to help | to hinder | to support | to thank
to advise, to recommend | to warn | to forbid, to ban | to order
to avoid | to face, to tackle | to look for | to prevent
to try | to succeed | to fail | to give up
to stop, to quit | to begin | to continue | to finish
to worry | to calm down | to get angry | to relax
in your place, if I were you | in my opinion | as you wish | on your behalf
maybe, if only | unfortunately | certainly | at least
rather, quite | not at all | extremely | almost
opinion | fact | idea | argument
to believe | to know | to hope | to doubt
to think | to know | to dream | to speak
truth | lie | secret | rumour
to agree | to be right | to be wrong | to argue
in my opinion | according to them | in general | in reality
right, fair | wrong | unfair | useless
to seem | to become | to be | to pretend
society | community | state | culture
environment | nature | climate | landscape
quantity | quality | size | weight
piece | slice | half | portion
bottle | glass | can | box
enough, quite | too much, too | quite a lot | too little
nobody, no one | someone, somebody | everyone | nothing
change (money), rest | receipt | price | discount
box | bag | basket | drawer
to be enough | to be too much | to be left over | to run out
to need | to want | to be able to | to have to
to deal with, to take care of | to neglect, to overlook | to worry about | to complain about
favour | gift, present | advice, tip | promise
loan | debt | payment | savings
to give back, to return | to borrow | to keep | to lend
to show | to hide | to look at | to describe
to explain | to understand | to ask | to translate
to promise | to swear | to lie | to refuse
to trust | to suspect | to doubt | to depend
to forget | to remember | to learn | to recognise
trust, confidence | respect | suspicion | jealousy
secret | promise | lie | surprise
neighbour | landlord | guest | flatmate
agreed, all right | not at all | never mind | of course not
gladly, with pleasure | reluctantly | unfortunately | by chance
instructions | rules | questions | exercises
to switch on, to light | to switch off | to open | to close
to press | to pull | to turn | to lift
to wait | to hurry | to stop | to arrive
to turn | to cross | to go straight | to go back
to fill | to empty | to pour | to close
to check | to correct | to change | to count
screen | button | keyboard | mouse
network, net | signal | website | cable
careful, attentive | distracted | careless | curious
immediately, right away | later | soon, shortly | slowly
character, personality | mood | behaviour | appearance
shy | outgoing | nice, likeable | proud
unpleasant, unfriendly | nice, likeable | boring | funny
honest | dishonest | reliable | generous
lazy | hard-working | stubborn | tired
stubborn | flexible | patient | impulsive
reliable | unreliable | punctual | honest
polite, well-mannered | rude | kind | spoilt
angry | jealous | happy, glad | worried
to resemble, to look like | to imitate | to admire | to differ from
to get along | to argue | to get to know each other | to say goodbye
relationship | friendship | marriage | separation
work, job | holiday, vacation | hobby | career
interview | meeting | contract | application
company, business | office | factory | shop, store
salary | tax | pension | bonus
experience | skill, competence | qualification | ambition
boss | colleague | employee | client
to hire | to resign | to dismiss | to retire
to earn | to spend | to save | to invest
available | busy | absent | punctual
full-time | part-time | freelance | on probation
after | before | while | until
since, because | although | so, therefore | unless
so, therefore | however | because | moreover, furthermore
habit | hobby | rule | exception
surprise | joke | disappointment | reward
to realise | to forget | to misunderstand | to imagine
booking, reservation | cancellation | appointment | invitation
early, in advance | late | on time | at the last minute
by now | not yet | once again | from now on
to be missing, to lack | to be enough | to arrive | to remain
to leave (something), to let | to take | to keep | to bring
in short, so-so | for example | above all | by the way
custom | tradition | law | belief
Christmas | Easter | New Year's Day | Epiphany
saint | priest | pope | angel
flag | national anthem | coat of arms | border
citizenship | nationality | residence | identity card
dialect | accent | language | slang
foreign, foreigner | native | tourist | citizen
to celebrate | to give as a gift | to invite | to congratulate
to respect | to despise | to obey | to ignore
forbidden | compulsory, mandatory | allowed | optional
good manners | bad manners | good mood | common sense
hypothesis | conclusion | theory | proof, test, rehearsal
inheritance | wealth | debt | gift, present
wealth | poverty | happiness | luck
power | freedom | duty | weakness
to give up | to insist | to accept | to keep trying
to imagine | to remember | to describe | to plan
to achieve, to carry out | to plan | to abandon | to fail
regret | desire | pride | relief
opportunity | risk | obstacle | advantage
unlikely | impossible | likely | certain
otherwise | therefore | likewise | meanwhile
even | only | almost | at least
should, in the event that | unless | although | as soon as
to fear | to hope | to hate | to dare
to doubt | to be certain | to believe | to deny
to suspect | to accuse | to trust | to discover
suspicion | trust, confidence | accusation | clue
proof, test, rehearsal | clue | mistake, error | reason
witness | suspect | judge | victim
guilty | innocent | suspicious | harmless
it may be, perhaps | it's certain | it's impossible | it's necessary
probably | certainly | rarely | obviously
it's a pity, it's a shame | it's a pleasure | it's a joke | it's a relief
to disappear | to appear | to hide | to escape
to hide | to find | to show | to steal
to solve | to complicate | to discuss | to discover
although | because | unless | so that
so that | although | provided that, as long as | before
provided that, as long as | unless | although | so that
unless | as soon as | provided that, as long as | even though, even if
despite, although | because of | thanks to | instead of
even though, even if | as if | so that | unless
advantage | disadvantage | opportunity | risk
to maintain, to support | to deny | to oppose | to doubt
to demonstrate, to prove | to deny | to assume | to hide
to convince | to deceive | to discourage | to force
point of view | starting point | turning point | weak point
consequence | cause | reason | purpose
to reach, to achieve | to miss | to leave | to follow
government | parliament | opposition | party
law | right | rule | trial
elections | reforms | demonstrations | negotiations
citizen | politician | foreigner | mayor
vote, grade | election | exam | speech
fake news story | breaking news | front page | news programme
strike | demonstration | riot | holiday, vacation
tax | fine | salary | refund
rights | duties | laws | privileges
to approve, to pass | to reject | to propose | to discuss
to forbid, to ban | to allow | to demand, to expect | to advise, to recommend
to increase | to decrease | to remain stable | to improve
poll, survey | election | debate | article
to regret, to repent | to boast | to apologise | to be satisfied
mistake, error | success | excuse | doubt
fault, blame | merit | punishment | excuse
to reproach, to scold | to praise | to forgive | to punish
forgiveness | revenge | apology | punishment
to disappoint | to satisfy | to surprise | to deceive
disappointment | satisfaction | surprise | regret
failure, bankruptcy | success | attempt | victory
success | failure, bankruptcy | attempt | luck
occasion, chance, bargain | obstacle | event | coincidence
because of | thanks to | in spite of | instead of
it's too late now | it's still early | it's about time | there's no hurry
to state, to claim | to deny | to ask | to suggest
to admit | to deny | to hide | to accuse
to confirm | to deny | to cancel | to doubt
to update | to delete | to copy | to publish
gossip | truth | secret | joke
source | evidence | reader | journalist
to report, to pass on | to keep quiet | to invent | to ask
to misunderstand | to understand | to explain | to ignore
misunderstanding | agreement | argument | explanation
the next day | the day before | the same day | the next week
statement | question | secret | interview
quotation | summary | translation | title
expectation | disappointment | reality | intention
to foresee, to predict | to remember | to prevent | to plan
forecast, prediction | result | memory | report
to surprise | to bore | to frighten | to disappoint
to expect | to fear | to forget | to refuse
to come true | to fall apart | to go wrong | to be forgotten
goal, objective | obstacle | starting point | result
challenge | victory | prize | defeat
to face, to tackle | to avoid | to postpone | to ignore
to overcome, to pass | to fail | to avoid | to repeat
to postpone | to cancel | to bring forward | to confirm
even, actually | almost | at least | not even
in the meantime | in the end | at the beginning | straight afterwards
to repair, to fix | to break | to replace | to clean
fault, breakdown | repair | spare part | improvement
guarantee, warranty | receipt | insurance | contract
complaint | compliment | request | refund
refund | discount | payment | exchange
to demand, to expect | to offer | to refuse | to beg
to obtain, to get | to lose, to miss | to ask for | to offer
patience | courage | anger | curiosity
bureaucracy | democracy | economy | justice
counter, service window | waiting room | entrance | office
signature | date | stamp | surname
form | envelope | receipt | certificate
to expire | to renew | to begin | to last
to insist | to give up | to agree | to hesitate
moreover, furthermore | however | for example | otherwise
and yet | and so | and then | or else
instead, on the other hand | therefore | also | for example
that is, namely | for example | perhaps | except
on the other hand | in the same way | first of all | as a result
consequently, as a result | on the contrary | by chance | for example
development | decline | beginning | obstacle
research, search | discovery | experiment | teaching
pollution | recycling | waste | deforestation
climate change | renewable energy | air pollution | weather forecast
unemployment | employment | poverty | retirement
sustainable | harmful | temporary | expensive
to neglect, to overlook | to look after | to notice | to exaggerate
good luck, break a leg | congratulations | enjoy your meal | have a good trip
to look forward to | to dread | to lose patience | to be late
to make a good impression | to make a fool of oneself | to show off | to make friends
to be a spendthrift | to be stingy | to be generous | to be clumsy
to cost a fortune | to cost next to nothing | to be worth it | to save money
to make fun of, to tease | to take seriously | to flatter | to ignore
to be broke | to be rich | to be in debt | to be lucky
novel | short story | poetry, poem | play
writer | poet | reader | publisher
century | decade | year | era
character (in a story) | author | narrator | reader
masterpiece | failure | sketch | draft
however | therefore | moreover, furthermore | because
thanks to | despite | because of | instead of
the day before | the next day | the same day | the year before
to deny | to admit | to confirm | to state, to claim
to decrease | to increase | to remain stable | to double
to forgive | to punish | to blame | to take revenge
disadvantage | advantage | consequence | benefit
innocent | guilty | naive | suspicious
freedom | slavery | equality | peace
tradition | novelty | legend | religion
to switch off | to switch on, to light | to unplug | to lower
to cross | to go around | to follow | to turn
button | screen | switch | handle
to be right | to be wrong | to be lucky | to be in a hurry
to be wrong | to be right | to be lucky | to be in a hurry
wrong | right, fair | strange | difficult
nice, likeable | unpleasant, unfriendly | shy | serious
jealous | angry | proud | selfish
`;

const parse = (groups) => groups.trim().split('\n').map((line) => line.split(' | '));
const BY_LANGUAGE = { en: parse(GROUPS_EN), nl: parse(GROUPS_NL) };
let groups = BY_LANGUAGE.en;

// The language the meanings are in. A meaning's text alone doesn't tell: "warm" is hot in Dutch.
export const setMeaningLanguage = (lang) => { groups = BY_LANGUAGE[lang] ?? BY_LANGUAGE.en; };

const plain = (text) => text.toLowerCase().replace(/\([^)]*\)/g, '').trim();
// "to lose, to miss" is two meanings; an option that shares one with the answer could be right as well.
const senses = (en) => en.split(',').map((s) => s.trim());
// "cold" and "cold (illness)" clash, "friend (male)" and "friend (female)" do not.
const clash = (a, b) => a === b || (plain(a) === plain(b) && !(a.includes('(') && b.includes('(')));
const overlaps = (a, b) => senses(a).some((s) => senses(b).some((t) => clash(s, t)));

export const relatedMeanings = (en) =>
  [...new Set(groups.filter((g) => g.includes(en)).flat())].filter((other) => !overlaps(en, other));

// Phrases and saved words of the learner's own have no group: prefer options that look alike.
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'is', 'it', 'in', 'de', 'het', 'een', 'te', 'van']);
const terms = (en) => plain(en).split(/[^\p{L}']+/u).filter((t) => t && !STOP.has(t));
function likeness(a, b) {
  const want = new Set(terms(a));
  const shared = new Set(terms(b).filter((t) => want.has(t))).size;
  const sameKind = a.startsWith('to ') === b.startsWith('to ') && a.endsWith('?') === b.endsWith('?');
  return shared * 2 + (sameKind ? 1 : 0) - Math.abs(a.length - b.length) / 20;
}

const byLikeness = (word, pool) => shuffle(pool)
  .filter((w) => w.it !== word.it && !overlaps(w.en, word.en))
  .sort((a, b) => likeness(word.en, b.en) - likeness(word.en, a.en));

// Wrong meanings for an Italian word or phrase.
export function similarMeanings(word, pool, count = 3) {
  const close = shuffle(relatedMeanings(word.en));
  const rest = byLikeness(word, pool).map((w) => w.en);
  return [...new Set([...close, ...rest])].slice(0, count);
}

// Wrong Italian answers for a meaning: only words the pool can supply.
export function similarItalian(word, pool, count = 3) {
  const related = new Set(relatedMeanings(word.en));
  const rest = byLikeness(word, pool);
  const close = rest.filter((w) => related.has(w.en));
  return [...new Set([...shuffle(close), ...rest].map((w) => w.it))].slice(0, count);
}
