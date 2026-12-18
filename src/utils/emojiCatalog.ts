export type EmojiCatalogCategoryId = 'trading' | 'smileys' | 'symbols' | 'animals';

export interface EmojiCatalogItem {
  symbol: string;
  name: string;
  keywords: readonly string[];
  category: EmojiCatalogCategoryId;
}

export interface EmojiCatalogCategory {
  id: EmojiCatalogCategoryId;
  label: string;
  shortLabel: string;
  icon: string;
}

export const EMOJI_CATALOG_CATEGORIES: readonly EmojiCatalogCategory[] = [
  { id: 'trading', label: 'Trading & Crypto', shortLabel: 'Trading', icon: '🚀' },
  { id: 'smileys', label: 'Smileys & Gestures', shortLabel: 'Smileys', icon: '😎' },
  { id: 'symbols', label: 'Symbols & Objects', shortLabel: 'Symbols', icon: '🎯' },
  { id: 'animals', label: 'Animals & Nature', shortLabel: 'Nature', icon: '🐂' },
];

type CompactEntry = readonly [symbol: string, name: string, keywords: string];

function expandCategory(
  category: EmojiCatalogCategoryId,
  entries: readonly CompactEntry[]
): EmojiCatalogItem[] {
  return entries.map(([symbol, name, kw]) => ({
    symbol,
    name,
    keywords: kw ? kw.split(' ') : [],
    category,
  }));
}

const TRADING_ENTRIES: readonly CompactEntry[] = [
  ['🚀', 'Rocket', 'moon pump breakout launch send bullish'],
  ['🐂', 'Bull', 'bullish long rally uptrend market'],
  ['🐻', 'Bear', 'bearish short dump downtrend market'],
  ['💀', 'Skull', 'rekt dead liquidated rug crash'],
  ['🎯', 'Bullseye Target', 'target tp takeprofit goal entry hit'],
  ['🏁', 'Checkered Flag', 'finish target exit complete milestone'],
  ['🚩', 'Red Flag', 'warning danger scam rug bear risk'],
  ['🏴‍☠️', 'Pirate Flag', 'pirate risk danger degen'],
  ['💣', 'Bomb', 'crash dump nuke drop volatility'],
  ['⚠️', 'Warning', 'alert caution risk stop watch'],
  ['💰', 'Money Bag', 'profit cash bag rich wealth gain'],
  ['👀', 'Eyes', 'watch watching look setup alert'],
  ['🔥', 'Fire', 'hot momentum trending lit rally'],
  ['⬆️', 'Up Arrow', 'up long bullish higher pump'],
  ['⬇️', 'Down Arrow', 'down short bearish lower dump'],
  ['↗️', 'Up-Right Arrow', 'uptrend rally breakout bullish'],
  ['↘️', 'Down-Right Arrow', 'downtrend selloff bearish drop'],
  ['✅', 'Checkmark', 'confirm valid win filled hit yes'],
  ['❌', 'Cross Mark', 'invalid stop loss fail rejected no'],
  ['📈', 'Chart Increasing', 'bullish uptrend stonks green gain'],
  ['📉', 'Chart Decreasing', 'bearish downtrend red loss crash'],
  ['💎', 'Diamond', 'hodl gem hands hold strong'],
  ['🏆', 'Trophy', 'win winner ath record profit'],
  ['👑', 'Crown', 'king btc leader ath dominance'],
  ['⚡', 'Lightning', 'fast flash spike scalp volatility'],
  ['💵', 'Dollar Banknote', 'usd cash fiat money profit'],
  ['💸', 'Money with Wings', 'loss spend bleed outflow fee'],
  ['🪙', 'Coin', 'crypto token btc eth altcoin'],
  ['🏦', 'Bank', 'fed liquidity institution macro'],
  ['🐳', 'Spouting Whale', 'whale big money smart accumulation'],
  ['🦈', 'Shark', 'predator stop hunt liquidity sweep'],
  ['🙌', 'Raising Hands', 'diamond hands celebrate win'],
  ['💪', 'Flexed Biceps', 'strong support strength conviction'],
  ['🧠', 'Brain', 'smart iq thesis analysis'],
  ['⏳', 'Hourglass', 'wait patience consolidate time'],
  ['⏰', 'Alarm Clock', 'trigger alert wake session open'],
  ['🔔', 'Bell', 'alert notification signal'],
  ['📢', 'Loudspeaker', 'news catalyst announcement fud'],
  ['🚨', 'Police Car Light', 'emergency alert liquidation spike'],
  ['🛑', 'Stop Sign', 'stop loss sl halt resistance'],
  ['☢️', 'Radioactive', 'toxic nuke crash danger'],
  ['💯', 'Hundred Points', 'perfect conviction 100 exact'],
  ['✨', 'Sparkles', 'clean setup magic breakout'],
  ['⭐', 'Star', 'favorite key level important'],
  ['☄️', 'Comet', 'meteor parabolic fast move'],
  ['🌕', 'Full Moon', 'moon ath peak cycle'],
  ['🌑', 'New Moon', 'bottom cycle reset'],
  ['🛸', 'Flying Saucer', 'ufo moon parabolic alien'],
  ['✈️', 'Airplane', 'takeoff flight rally'],
  ['🏎️', 'Racing Car', 'lambo fast pump'],
  ['🛥️', 'Motor Boat', 'yacht rich profit'],
  ['🔍', 'Magnifying Glass', 'research inspect zoom check'],
  ['📌', 'Pushpin', 'pin anchor level support resistance'],
  ['🔒', 'Locked', 'lock profit secure safe'],
  ['🔑', 'Key', 'key level pivot breakout'],
  ['🛡️', 'Shield', 'hedge protect support defense'],
  ['⚔️', 'Crossed Swords', 'battle bulls bears chop'],
  ['🧭', 'Compass', 'trend direction macro bias'],
  ['⚖️', 'Balance Scale', 'fair value equilibrium range'],
  ['🧲', 'Magnet', 'liquidity pool gap target pull'],
  ['🔮', 'Crystal Ball', 'prediction forecast projection'],
  ['🎲', 'Game Die', 'gamble degen binary event'],
  ['🎰', 'Slot Machine', 'casino gamble leverage'],
  ['📊', 'Bar Chart', 'volume stats data analytics'],
  ['💼', 'Briefcase', 'portfolio fund institution'],
  ['🧾', 'Receipt', 'fill execution order trade'],
  ['💳', 'Credit Card', 'buy deposit spend'],
  ['🟢', 'Green Circle', 'buy long bullish go'],
  ['🔴', 'Red Circle', 'sell short bearish stop'],
  ['🟡', 'Yellow Circle', 'neutral wait caution'],
  ['🔵', 'Blue Circle', 'info note level'],
  ['🟣', 'Purple Circle', 'zone fvg orderblock'],
  ['🏴', 'Black Flag', 'capitulation bear'],
  ['🏳️', 'White Flag', 'surrender exit flat'],
  ['📈', 'Upward Trend', 'breakout momentum'],
  ['🧨', 'Firecracker', 'catalyst squeeze explosion'],
  ['🪝', 'Hook', 'liquidity grab sweep trap'],
  ['🪤', 'Mouse Trap', 'bull trap bear trap fakeout'],
];

const SMILEYS_ENTRIES: readonly CompactEntry[] = [
  ['😀', 'Grinning Face', 'happy smile joy'],
  ['😄', 'Grinning Face with Smiling Eyes', 'happy glad'],
  ['😁', 'Beaming Face', 'grin excited'],
  ['😂', 'Face with Tears of Joy', 'laugh lol funny'],
  ['🤣', 'Rolling on the Floor Laughing', 'rofl lmao funny'],
  ['😉', 'Winking Face', 'wink hint'],
  ['😊', 'Smiling Face with Smiling Eyes', 'happy warm'],
  ['😇', 'Smiling Face with Halo', 'angel innocent safe'],
  ['🥰', 'Smiling Face with Hearts', 'love adore'],
  ['😍', 'Heart Eyes', 'love bullish adore'],
  ['🤩', 'Star-Struck', 'amazed wow excited'],
  ['😎', 'Smiling Face with Sunglasses', 'cool chill confident chad'],
  ['🤑', 'Money-Mouth Face', 'rich greedy profit cash'],
  ['🤗', 'Hugging Face', 'hug support comfort'],
  ['🤭', 'Face with Hand Over Mouth', 'oops giggle secret'],
  ['🤫', 'Shushing Face', 'quiet alpha secret'],
  ['🤔', 'Thinking Face', 'hmm ponder wonder analyze'],
  ['🫡', 'Saluting Face', 'respect salute sir'],
  ['🤐', 'Zipper-Mouth Face', 'silent secret quiet'],
  ['🤨', 'Face with Raised Eyebrow', 'skeptical doubt sus'],
  ['😐', 'Neutral Face', 'flat chop sideways'],
  ['😑', 'Expressionless Face', 'bored flat dull'],
  ['😏', 'Smirking Face', 'smug confident knew'],
  ['😒', 'Unamused Face', 'annoyed meh'],
  ['🙄', 'Face with Rolling Eyes', 'eyeroll whatever'],
  ['😬', 'Grimacing Face', 'awkward nervous tense'],
  ['😌', 'Relieved Face', 'phew safe survived'],
  ['😴', 'Sleeping Face', 'bored sideways zzz'],
  ['🤤', 'Drooling Face', 'want hungry juicy setup'],
  ['😵', 'Face with Crossed-Out Eyes', 'dizzy stunned shock'],
  ['😵‍💫', 'Face with Spiral Eyes', 'confused whipsaw chop'],
  ['🤯', 'Exploding Head', 'mind blown shock crazy'],
  ['🤠', 'Cowboy Hat Face', 'wild west degen yeehaw'],
  ['🥳', 'Partying Face', 'party celebrate ath'],
  ['🥸', 'Disguised Face', 'incognito stealth whale'],
  ['😕', 'Confused Face', 'unsure puzzled'],
  ['😟', 'Worried Face', 'nervous anxious'],
  ['😮', 'Face with Open Mouth', 'wow surprised'],
  ['😯', 'Hushed Face', 'shocked quiet'],
  ['😲', 'Astonished Face', 'shocked amazed'],
  ['😳', 'Flushed Face', 'embarrassed shock'],
  ['🥺', 'Pleading Face', 'please hope pray'],
  ['😢', 'Crying Face', 'sad tear loss'],
  ['😭', 'Loudly Crying Face', 'sobbing rekt pain'],
  ['😱', 'Face Screaming in Fear', 'panic crash fear'],
  ['😖', 'Confounded Face', 'pain frustrated'],
  ['😣', 'Persevering Face', 'hold endure struggle'],
  ['😞', 'Disappointed Face', 'sad missed'],
  ['😓', 'Downcast Face with Sweat', 'stress nervous'],
  ['😤', 'Face with Steam From Nose', 'determined triumph'],
  ['😡', 'Enraged Face', 'angry mad furious'],
  ['🤬', 'Face with Symbols on Mouth', 'curse mad stopped out'],
  ['😈', 'Smiling Face with Horns', 'devil mischievous'],
  ['👿', 'Angry Face with Horns', 'evil bear'],
  ['🤡', 'Clown Face', 'clown fool bad trade'],
  ['💩', 'Pile of Poo', 'shitcoin trash bad'],
  ['👻', 'Ghost', 'ghosted vanished dead'],
  ['👽', 'Alien', 'weird out of this world'],
  ['🤖', 'Robot', 'bot algo automated'],
  ['🥶', 'Cold Face', 'frozen winter bear'],
  ['🥵', 'Hot Face', 'overheated overbought'],
  ['🤢', 'Nauseated Face', 'sick dump gross'],
  ['🤮', 'Face Vomiting', 'puke dump sick'],
  ['🤧', 'Sneezing Face', 'sick achoo'],
  ['🤒', 'Face with Thermometer', 'sick weak'],
  ['🤕', 'Face with Head-Bandage', 'hurt bruised loss'],
  ['👍', 'Thumbs Up', 'good yes approve long'],
  ['👎', 'Thumbs Down', 'bad no reject short'],
  ['👏', 'Clapping Hands', 'bravo congrats applause'],
  ['🤝', 'Handshake', 'deal agree partnership'],
  ['🙏', 'Folded Hands', 'pray hope please'],
  ['✌️', 'Victory Hand', 'peace win two'],
  ['🤞', 'Crossed Fingers', 'luck hope'],
  ['🤟', 'Love-You Gesture', 'rock cool'],
  ['🤙', 'Call Me Hand', 'chill shaka'],
  ['👌', 'OK Hand', 'perfect nice clean'],
  ['🤌', 'Pinched Fingers', 'chef kiss precise'],
  ['👆', 'Backhand Index Pointing Up', 'point up look'],
  ['👇', 'Backhand Index Pointing Down', 'point down look'],
  ['👈', 'Backhand Index Pointing Left', 'point left previous'],
  ['👉', 'Backhand Index Pointing Right', 'point right next'],
  ['☝️', 'Index Pointing Up', 'one note important'],
  ['✋', 'Raised Hand', 'stop wait pause'],
  ['👋', 'Waving Hand', 'hello bye exit'],
  ['✍️', 'Writing Hand', 'note journal log'],
  ['🫶', 'Heart Hands', 'love appreciate'],
  ['👊', 'Oncoming Fist', 'punch boom solid'],
  ['✊', 'Raised Fist', 'power hold resist'],
  ['🫡', 'Salute', 'respect'],
];

const SYMBOLS_ENTRIES: readonly CompactEntry[] = [
  ['➡️', 'Right Arrow', 'right forward next'],
  ['⬅️', 'Left Arrow', 'left back'],
  ['↙️', 'Down-Left Arrow', 'southwest'],
  ['↖️', 'Up-Left Arrow', 'northwest'],
  ['↕️', 'Up-Down Arrow', 'range volatile vertical'],
  ['↔️', 'Left-Right Arrow', 'sideways range chop'],
  ['🔄', 'Counterclockwise Arrows', 'flip reversal cycle rotate'],
  ['🔁', 'Repeat Button', 'loop cycle repeat'],
  ['🔀', 'Shuffle Tracks', 'random mix chop'],
  ['⏫', 'Fast Up Button', 'fast pump surge'],
  ['⏬', 'Fast Down Button', 'fast dump plunge'],
  ['🔺', 'Red Triangle Pointed Up', 'triangle up delta'],
  ['🔻', 'Red Triangle Pointed Down', 'triangle down drop'],
  ['🔶', 'Large Orange Diamond', 'orange diamond marker'],
  ['🔷', 'Large Blue Diamond', 'blue diamond marker'],
  ['🟠', 'Orange Circle', 'orange btc dot'],
  ['⚪', 'White Circle', 'white neutral dot'],
  ['⚫', 'Black Circle', 'black dot'],
  ['🟩', 'Green Square', 'green bull box'],
  ['🟥', 'Red Square', 'red bear box'],
  ['🟨', 'Yellow Square', 'yellow caution box'],
  ['🟦', 'Blue Square', 'blue info box'],
  ['🟪', 'Purple Square', 'purple zone box'],
  ['❤️', 'Red Heart', 'love favorite heart'],
  ['💚', 'Green Heart', 'bullish love green'],
  ['💙', 'Blue Heart', 'blue trust'],
  ['💜', 'Purple Heart', 'purple love'],
  ['🖤', 'Black Heart', 'dark black'],
  ['💛', 'Yellow Heart', 'gold yellow'],
  ['💔', 'Broken Heart', 'loss heartbreak rekt'],
  ['❤️‍🔥', 'Heart on Fire', 'passion hot love'],
  ['❗', 'Red Exclamation Mark', 'alert urgent important'],
  ['❓', 'Red Question Mark', 'question unsure why'],
  ['‼️', 'Double Exclamation Mark', 'critical urgent'],
  ['⁉️', 'Exclamation Question Mark', 'wtf surprise'],
  ['🚫', 'Prohibited', 'no entry avoid block'],
  ['⛔', 'No Entry', 'stop block resistance'],
  ['🔞', 'No One Under Eighteen', 'nsfw extreme'],
  ['♻️', 'Recycling Symbol', 'retest cycle'],
  ['☑️', 'Check Box with Check', 'done verified'],
  ['✔️', 'Check Mark', 'ok check'],
  ['➕', 'Plus', 'add long scale'],
  ['➖', 'Minus', 'subtract trim short'],
  ['✖️', 'Multiply', 'times leverage x'],
  ['💲', 'Heavy Dollar Sign', 'dollar usd price'],
  ['💱', 'Currency Exchange', 'fx forex swap'],
  ['♾️', 'Infinity', 'forever unlimited'],
  ['💡', 'Light Bulb', 'idea thesis insight'],
  ['🔥', 'Flame', 'hot'],
  ['💥', 'Collision', 'boom breakout squeeze'],
  ['💫', 'Dizzy', 'star spin'],
  ['🌟', 'Glowing Star', 'highlight top'],
  ['🎉', 'Party Popper', 'celebrate win ath'],
  ['🎊', 'Confetti Ball', 'celebrate party'],
  ['🎈', 'Balloon', 'bubble inflate'],
  ['🎁', 'Wrapped Gift', 'airdrop bonus gift'],
  ['🥇', '1st Place Medal', 'gold first best'],
  ['🥈', '2nd Place Medal', 'silver second'],
  ['🥉', '3rd Place Medal', 'bronze third'],
  ['🎖️', 'Military Medal', 'veteran badge'],
  ['🔔', 'Notification Bell', 'ring alert'],
  ['🔕', 'Bell with Slash', 'mute silence'],
  ['📣', 'Megaphone', 'call signal shout'],
  ['💬', 'Speech Balloon', 'comment note'],
  ['💭', 'Thought Balloon', 'idea think'],
  ['🗓️', 'Spiral Calendar', 'event fomc earnings cpi'],
  ['📅', 'Calendar', 'date schedule'],
  ['⏱️', 'Stopwatch', 'timer speed scalp'],
  ['🧭', 'Direction Compass', 'bias'],
  ['📍', 'Round Pushpin', 'spot pin location'],
  ['📎', 'Paperclip', 'attach link'],
  ['✂️', 'Scissors', 'cut loss trim'],
  ['🔨', 'Hammer', 'hammer candle reversal'],
  ['🪓', 'Axe', 'chop cut'],
  ['🔧', 'Wrench', 'fix adjust tool'],
  ['⚙️', 'Gear', 'settings system'],
  ['🧱', 'Brick', 'wall resistance support'],
  ['🪜', 'Ladder', 'ladder orders scale'],
  ['⛓️', 'Chains', 'onchain blockchain'],
  ['📡', 'Satellite Antenna', 'signal broadcast'],
  ['🔋', 'Battery', 'energy momentum full'],
  ['🪫', 'Low Battery', 'exhaustion weak'],
  ['💻', 'Laptop', 'desk trading terminal'],
  ['📱', 'Mobile Phone', 'mobile app'],
  ['📷', 'Camera', 'snapshot screenshot'],
  ['☕', 'Hot Beverage', 'coffee morning session'],
  ['🍺', 'Beer Mug', 'cheers chill'],
  ['🥂', 'Clinking Glasses', 'toast celebrate'],
  ['🍿', 'Popcorn', 'watch drama volatility'],
  ['🌶️', 'Hot Pepper', 'spicy volatile'],
  ['🍋', 'Lemon', 'squeeze short squeeze'],
  ['🥩', 'Cut of Meat', 'beef steak'],
  ['🍕', 'Pizza', 'bitcoin pizza'],
  ['💊', 'Pill', 'copium hopium'],
  ['🩹', 'Adhesive Bandage', 'recovery bounce'],
  ['⚰️', 'Coffin', 'dead rip liquidated'],
  ['🪦', 'Headstone', 'rip bottom grave'],
];

const ANIMALS_ENTRIES: readonly CompactEntry[] = [
  ['🐂', 'Ox Bull', 'bullish market'],
  ['🐃', 'Water Buffalo', 'bullish strong'],
  ['🐄', 'Cow', 'cash cow'],
  ['🐻', 'Bear Face', 'bearish market'],
  ['🐻‍❄️', 'Polar Bear', 'winter bear cold'],
  ['🐺', 'Wolf', 'wolf wall street pack'],
  ['🦊', 'Fox', 'smart clever metamask'],
  ['🦁', 'Lion', 'king fierce bold'],
  ['🐯', 'Tiger', 'fierce aggressive'],
  ['🦅', 'Eagle', 'vision macro america'],
  ['🦉', 'Owl', 'night owl wise'],
  ['🦈', 'Shark Fin', 'predator sweep'],
  ['🐳', 'Whale', 'whale huge'],
  ['🐋', 'Blue Whale', 'giant whale'],
  ['🐬', 'Dolphin', 'smart nimble'],
  ['🐙', 'Octopus', 'kraken multi'],
  ['🦀', 'Crab', 'crab market sideways chop'],
  ['🦞', 'Lobster', 'red'],
  ['🦐', 'Shrimp', 'retail small holder'],
  ['🐸', 'Frog', 'pepe meme crypto'],
  ['🐶', 'Dog Face', 'doge meme pup'],
  ['🐕', 'Dog', 'shiba doge'],
  ['🐱', 'Cat Face', 'dead cat bounce'],
  ['🦄', 'Unicorn', 'uniswap rare 10x'],
  ['🐉', 'Dragon', 'dragonfly doji power'],
  ['🐲', 'Dragon Face', 'power asia'],
  ['🦖', 'T-Rex', 'dinosaur huge'],
  ['🐍', 'Snake', 'sneaky trap'],
  ['🐢', 'Turtle', 'slow steady'],
  ['🐇', 'Rabbit', 'fast hop'],
  ['🐎', 'Horse', 'fast gallop'],
  ['🦍', 'Gorilla', 'ape in degen'],
  ['🐒', 'Monkey', 'ape monkey'],
  ['🐝', 'Honeybee', 'busy buzz'],
  ['🦋', 'Butterfly', 'harmonic pattern'],
  ['🦇', 'Bat', 'harmonic bat'],
  ['🦆', 'Duck', 'duck'],
  ['🦢', 'Swan', 'black swan event'],
  ['🦩', 'Flamingo', 'pink'],
  ['🦚', 'Peacock', 'showoff'],
  ['🐘', 'Elephant', 'big heavy'],
  ['🦏', 'Rhinoceros', 'charge breakout'],
  ['🐐', 'Goat', 'greatest of all time'],
  ['🐑', 'Ewe Sheep', 'herd retail'],
  ['🐓', 'Rooster', 'morning open'],
  ['🐧', 'Penguin', 'pudgy cold'],
  ['🐼', 'Panda', 'panda'],
  ['🐨', 'Koala', 'chill'],
  ['☀️', 'Sun', 'bright sunny bull'],
  ['🌤️', 'Sun Behind Small Cloud', 'mostly clear'],
  ['⛅', 'Sun Behind Cloud', 'mixed uncertain'],
  ['🌧️', 'Cloud with Rain', 'rainy bearish'],
  ['⛈️', 'Cloud with Lightning and Rain', 'storm volatility'],
  ['🌩️', 'Cloud with Lightning', 'shock flash'],
  ['🌪️', 'Tornado', 'chaos volatility'],
  ['🌈', 'Rainbow', 'rainbow chart hope'],
  ['❄️', 'Snowflake', 'crypto winter freeze'],
  ['🌊', 'Water Wave', 'elliott wave liquidity'],
  ['🌋', 'Volcano', 'eruption breakout'],
  ['🌍', 'Globe Europe-Africa', 'global macro world'],
  ['🌎', 'Globe Americas', 'us session'],
  ['🌏', 'Globe Asia-Australia', 'asia session'],
  ['🌙', 'Crescent Moon', 'night moon'],
  ['🌞', 'Sun with Face', 'happy sun'],
  ['🌲', 'Evergreen Tree', 'green steady'],
  ['🌳', 'Deciduous Tree', 'growth'],
  ['🌴', 'Palm Tree', 'vacation rich'],
  ['🌵', 'Cactus', 'dry illiquid'],
  ['🍀', 'Four Leaf Clover', 'luck lucky'],
  ['🌱', 'Seedling', 'early seed growth'],
  ['🌿', 'Herb', 'green fresh'],
  ['🍁', 'Maple Leaf', 'fall autumn'],
  ['🌹', 'Rose', 'red beauty'],
  ['🌻', 'Sunflower', 'bright'],
  ['🍄', 'Mushroom', 'pop up'],
];

function dedupeBySymbol(items: EmojiCatalogItem[]): EmojiCatalogItem[] {
  const seen = new Set<string>();
  const out: EmojiCatalogItem[] = [];
  for (const item of items) {
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    out.push(item);
  }
  return out;
}

export const EMOJI_CATALOG: readonly EmojiCatalogItem[] = [
  ...dedupeBySymbol(expandCategory('trading', TRADING_ENTRIES)),
  ...dedupeBySymbol(expandCategory('smileys', SMILEYS_ENTRIES)),
  ...dedupeBySymbol(expandCategory('symbols', SYMBOLS_ENTRIES)),
  ...dedupeBySymbol(expandCategory('animals', ANIMALS_ENTRIES)),
];

const CATALOG_BY_SYMBOL = new Map<string, EmojiCatalogItem>();
for (const item of EMOJI_CATALOG) {
  if (!CATALOG_BY_SYMBOL.has(item.symbol)) {
    CATALOG_BY_SYMBOL.set(item.symbol, item);
  }
}

export function getCatalogItemBySymbol(symbol: string): EmojiCatalogItem | null {
  return CATALOG_BY_SYMBOL.get(symbol) ?? null;
}

export function getCatalogItemsByCategory(
  category: EmojiCatalogCategoryId
): readonly EmojiCatalogItem[] {
  return EMOJI_CATALOG.filter((item) => item.category === category);
}

/**
 * Ranks matching catalog items across all categories (or a specific category).
 * Deduplicates identical symbols across categories when searching globally.
 */
export function searchEmojiCatalog(
  query: string,
  category: EmojiCatalogCategoryId | 'all' = 'all'
): EmojiCatalogItem[] {
  const q = query.trim().toLowerCase();
  const pool =
    category === 'all'
      ? EMOJI_CATALOG
      : EMOJI_CATALOG.filter((item) => item.category === category);

  if (!q) {
    return [...pool];
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: EmojiCatalogItem; score: number }> = [];
  const seenSymbols = new Set<string>();

  for (const item of pool) {
    if (seenSymbols.has(item.symbol)) continue;
    const nameLower = item.name.toLowerCase();
    const haystack = `${item.symbol} ${nameLower} ${item.keywords.join(' ')}`;

    let matchesAll = true;
    for (const token of tokens) {
      if (!haystack.includes(token)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    let score = 0;
    if (item.symbol === q || nameLower === q) {
      score += 100;
    } else if (nameLower.startsWith(q)) {
      score += 70;
    } else if (nameLower.includes(q)) {
      score += 45;
    }
    for (const kw of item.keywords) {
      if (kw === q) score += 60;
      else if (kw.startsWith(q)) score += 30;
      else if (tokens.some((t) => kw.includes(t))) score += 15;
    }
    // Slight preference for pinned Trading & Crypto matches on ties
    if (item.category === 'trading') score += 5;

    seenSymbols.add(item.symbol);
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}
