# How do simultaneous-turn games present planning vs. resolving and teach their counters?

Research for [#60](https://github.com/Hojou/joust-kidding/issues/60), part of the controls-and-feedback map [#55](https://github.com/Hojou/joust-kidding/issues/55). Date: 2026-12-09.

**Method:** desk research only. I did not play or measure any game for this note. Every claim cites its source, and each source carries a trust tag:
- *(dev)*: the developer's or designer's own words (postmortem, interview quote, design article).
- *(official)*: a publisher's rulebook, manual or store page.
- *(press)*: a journalist's article.
- *(ref)*: a community reference (wiki, glossary). I used these only for game behaviour that no first-party page states. Bulbapedia and Marvel Snap's official FAQ blocked automated fetches, so a few details come from *(ref)* or *(press)* pages instead.

**Terms:** this note uses **Plan** for a player's current Action and direction. `GLOSSARY.md` on `main` still says "Lock-In"; PR #65 renames it.

**Scale warning.** Most well-documented simultaneous-turn games give each player 45–75 s to decide (Pokémon, Hearthstone, Marvel Snap) or unlimited time (Frozen Synapse). Joust Kidding's Planning Phase is 1–2.5 s. Its timing problems are closer to a rhythm game's than a card game's. The closest well-documented relative is Crypt of the NecroDancer, which also runs at 120 BPM.

## Answer in brief

1. **Urgent planning, readable resolution.**
   - Card games put the timer on the commit control and only make it loud near the end. Marvel Snap's End Turn button doubles as the timer. Hearthstone's rope appears only in roughly the last 20 s of a 75 s turn.
   - Resolution is made readable by turning simultaneous choices into **one cause at a time, in a known order**:
     - Pokémon resolves in Speed order and names each result's effectiveness.
     - Marvel Snap reveals one player's cards first and glows that player's nameplate.
     - Diplomacy reads every order aloud, then adjudicates.
     - NecroDancer puts every actor on the same beat.
2. **Showing and changing your own pending order.**
   - The pending order is shown as persistent state you can see and edit until the deadline (Frozen Synapse, Pokémon's *Cancel*).
   - A missing or invalid order **defaults to Hold** (Diplomacy).
   - Joust Kidding has no commit button, so the Plan display itself has to do the commit button's job: it must always show what will happen if time runs out now.
3. **Teaching a counter triangle and explaining the result.**
   - Keep the options few and the relationships communicable (Sirlin's Yomi).
   - Show the relationship by animation, not text (Into the Breach).
   - Hint the matchup on the input itself once it is known (Pokémon BDSP's "Super effective" label under each move).
   - After the exchange, name the cause in one big word: "Counter!", "Reversal", "Punish Counter", "It's super effective!". Give each kind of win its own signature visual, such as the weapon flying out of the hand in Fire Emblem Engage's Break.
   - Telegraphs (Into the Breach) and intents (Slay the Spire) make losses feel like "my fault". They only apply to information that is not secret.
4. **Queuing and repeating.**
   - **Buffer:** accept input early and apply it at the first legal moment (fighting games, Celeste).
   - **Auto-repeat:** a held direction repeats (Tetris DAS). It can be "charged" during the dead time between pieces, so it fires the moment the next piece appears.
   - **Repeat until disturbed:** roguelike *run* commands repeat a step until something interesting happens (DCSS, Angband). The stop conditions are the real design work.

## 1. Making planning feel urgent and resolution readable

### The timer lives on the commit control, and gets loud late

- **Hearthstone** *(ref)*:
  - A turn lasts at most 75 s, plus non-playable "slush time" for animations.
  - "When the player reaches around the last 20 seconds of a turn, a fuse will appear across the board" and burns down. When it reaches the end, the turn ends automatically.
  - A player who let the timer expire without acting gets a faster fuse next turn, about 7 s.
  - Source: [Hearthstone Wiki, Gameplay](https://hearthstone.wiki.gg/wiki/Gameplay), which cites a [2015 Ben Brode post](https://twitter.com/bdbrode/status/640052398476537856).
  - The pattern: the urgency signal is **absent for most of the turn** and appears only when it matters.
- **Marvel Snap** *(press)*:
  - "The purple button at the bottom right doubles as a timer." The control you press to commit also shows how long you have left.
  - Source: [Game Developer, "Designers don't sleep on Marvel Snap's simultaneous turns"](https://www.gamedeveloper.com/game-platforms/designers-don-t-sleep-on-marvel-snap-s-simultaneous-turns), Bryant Francis, 2022-10-20.
- **Why simultaneous turns at all** *(dev)*:
  - Ben Brode on Snap: "We have simultaneous turns. While you're making your decisions, your opponent is making their decisions … It's double the speed, but not half of the decisions."
  - He also says it "just happens to also mean there's no waiting."
  - Source: [GamesBeat, "Ben Brode bets super speed will make Marvel Snap stand out"](https://gamesbeat.com/ben-brode-bets-super-speed-will-make-marvel-snap-stand-out/), 2022-06-01.
- **Pokémon tournament play** *(ref)*:
  - A separate 45 s Move Time per turn sits inside a 7-minute "Your Time" pool.
  - Source: [Victory Road, regulations](https://victoryroad.pro/champions-regulations/) *(ref)*. The pokemon.com regulations page returned 404 when fetched.

**What transfers:** in 1–2.5 s, the whole Planning Phase is "the rope". The card-game lesson is to keep **one** timer, on or next to the thing that shows your Plan. That is a lesson about where the timer goes, not about escalation.

### Resolution is serialized into one cause at a time

- **Pokémon** *(official)*:
  - Both sides choose, then "the Pokémon in battle with the highest Speed stat will get to use its move first", and certain moves let slower Pokémon act first.
  - Each result is reported in one of four named effectiveness tiers: "super effective", "effective", "not very effective" and "ineffective".
  - Source: [Pokémon Brilliant Diamond and Shining Pearl Trainer's Guide, Battling](https://diamondpearl.pokemon.com/en-us/trainersguide/fundamentals/battling/).
- **Marvel Snap** *(press)*:
  - "Priority determines which cards are flipped first in a turn", and "a player's nameplate will glow to indicate that they have priority."
  - Source: [Shacknews, "How does priority work in Marvel Snap?"](https://shacknews.com/article/137355/marvel-snap-priority-explained), 2023-10-10.
  - The order of resolution is shown **before** it happens, with a minimal cue.
- **Diplomacy** *(official)*:
  - Orders are written secretly, then "read aloud for the entire board" before adjudication. "All units move simultaneously."
  - "If two units are ordered into the same province with the same strength, they will 'bounce' back to their original provinces."
  - "Units ordered into each other's provinces cannot 'switch' positions." This is the same as Joust Kidding's Bounce rule for head-on swaps.
  - Source: [Diplomacy Quick Start Rules](https://renegadegamestudios.com/content/File%20Storage%20for%20site/Rulebooks/Diplomacy/DiplomacyRGS_QuickStartRules_lo.pdf), Renegade Game Studios / Hasbro, 2023.
  - Reading every order aloud is what makes a bounce explicable: everyone hears both causes.
- **Crypt of the NecroDancer** *(dev)*:
  - Ryan Clark first had enemies move between beats. He changed it so player and enemies move together, with the player's action taking priority. It "feel[s] much more unified when everything happens on the beat."
  - Source: [Game Developer, "Game Design Deep Dive: Finding the beat in Crypt of the NecroDancer"](https://gamedeveloper.com/audio/game-design-deep-dive-finding-the-beat-in-i-crypt-of-the-necrodancer-i-), Ryan Clark, 2014-09-17.
- **Frozen Synapse** *(official / ref)*:
  - "Plan your moves, test them out, then hit the 'Prime' button: both you and your enemy's turns are executed simultaneously." Source: [Steam store page](https://store.steampowered.com/app/98200/Frozen_Synapse/).
  - Each turn plays out about 5 s of simulation, and every previous turn can be reviewed. Source: [Wikipedia](https://en.wikipedia.org/wiki/Frozen_Synapse) *(ref)*.
  - The console port gave the player "control of the timebar … jump forwards and backwards in time". Source: [Game Developer, "Frozen Synapse Prime: our recreation"](https://www.gamedeveloper.com/business/frozen-synapse-prime-our-recreation-and-some-of-the-challenges) *(dev)*.
  - A replay is the slow-game answer to "what just happened?". Joust Kidding has no time for one, so it must get the same clarity live.

## 2. Showing your own pending order, and changing or cancelling it

- **Default when nothing valid is given** *(official)*:
  - Diplomacy: a unit "will hold by default if no order is given for that unit or if the order given for that unit is invalid."
  - Source: [Diplomacy Quick Start Rules](https://renegadegamestudios.com/content/File%20Storage%20for%20site/Rulebooks/Diplomacy/DiplomacyRGS_QuickStartRules_lo.pdf).
  - Joust Kidding already does this, since a missing Plan becomes Hold. The UI lesson is to make "Hold" a visible state, not an absence.
- **Back out before committing** *(official)*:
  - Pokémon: "Select a move to use it or choose 'Cancel' to return to the previous menu."
  - Source: [BDSP Trainer's Guide](https://diamondpearl.pokemon.com/en-us/trainersguide/fundamentals/battling/).
- **Plan, test, commit** *(official)*:
  - Frozen Synapse's loop is plan, test against a simulation, then Prime.
  - In the simulation you can give enemy units hypothetical orders, "assuming that enemy forces maintain their current strategies". Source: [Wikipedia](https://en.wikipedia.org/wiki/Frozen_Synapse) *(ref)*.
  - This is far too slow for 1–2.5 s, but it shows the idea: a pending order is something you **see play out** before it is final.
- **Show what will happen, not just what was chosen** *(dev)*:
  - Into the Breach "clearly communicates exactly what every unit on the map is going to do before it does it".
  - Source: [Game Developer, "Into the Breach dev on UI design"](https://gamedeveloper.com/design/-i-into-the-breach-i-dev-on-ui-design-sacrifice-cool-ideas-for-the-sake-of-clarity-every-time-), 2018-03-05, reporting a Rock Paper Shotgun interview.
- **Commit = deadline, not a button** *(press)*:
  - In Marvel Snap the turn plays out once both players press End Turn, and the button carries the timer.
  - Source: [Game Developer](https://www.gamedeveloper.com/game-platforms/designers-don-t-sleep-on-marvel-snap-s-simultaneous-turns).
  - Joust Kidding has decided against early resolution, so it has no equivalent "done" moment. The Plan display must therefore always answer "what happens if time runs out now?".

## 3. Teaching a counter triangle and explaining an exchange

### Keep the triangle small, and make each win pay differently

- **Sirlin's Yomi** *(dev)*:
  - Yomi "uses a core mechanism of rock, paper, scissors to resolve each combat": attack beats throw, throw beats block or dodge, and block or dodge beats attack.
  - The first design step is to give each option "way different payoffs for winning".
  - Ties are settled simply: "If you both attack at the same time, the faster one wins."
  - With 20 move types needing a lookup chart, "it would no longer be easy to understand."
  - Source: [Sirlin, "Designing Yomi"](https://sirlin.net/articles/designing-yomi).
- **The fighting-game core** *(ref)*:
  - The basic close-range interaction is RPS: "attacks beat throws, throws beat blocking, and blocking beats attacks".
  - Players "weight the RPS in your favor" through risk and reward.
  - Source: [infil.net Fighting Game Glossary, "RPS"](https://glossary.infil.net/).

### Teach by showing, and give up cool ideas for clarity

- **Into the Breach** *(dev)*:
  - Justin Ma: "As a game design principle, we would sacrifice cool ideas for the sake of clarity every time."
  - Playtesters often didn't understand a weapon after reading three sentences, while "showing that little animation of them moving is a thousand times more effective."
  - Source: [Game Developer](https://gamedeveloper.com/design/-i-into-the-breach-i-dev-on-ui-design-sacrifice-cool-ideas-for-the-sake-of-clarity-every-time-).
- **Into the Breach** *(dev)*:
  - Ma: "We wanted to make something where every death felt like your own fault. This lead us to use of telegraphed enemy attacks as a core mechanic."
  - Ma: "it's very clear how or why you failed so that you can feel like you can improve."
  - Source: [Game Developer, "Road to the IGF: Subset Games' Into the Breach"](https://gamedeveloper.com/game-platforms/road-to-the-igf-subset-games-i-into-the-breach-i-), 2018-02-23.
- **Slay the Spire** *(ref)*:
  - Intents "telegraph an enemy's actions on their upcoming turn". The icons are grouped as Attacking, Blocking, Debuffing, Buffing and Unknown, and attack icons scale with the damage band.
  - Source: [Slay the Spire Wiki, Intent](https://slaythespire.wiki.gg/wiki/Intent).
  - Mega Crit discussed how the intent icons replaced an earlier "next move" system in Ars Technica's *War Stories* ("How Slay the Spire's Original Interface Almost Killed the Game"). I could not fetch that video, so I cite only its existence.

### Hint the matchup on the input, once it is known

- **Pokémon BDSP** *(official)*:
  - If you've already registered the opposing Pokémon, you "can see how effective each of your Pokémon's moves would be before selecting one in battle. Just look for labels like 'Effective' or 'Super effective' beneath the move names."
  - Source: [BDSP Trainer's Guide](https://diamondpearl.pokemon.com/en-us/trainersguide/fundamentals/battling/).
  - The counter relationship is printed on the button you press, and only after you have met that opponent.

### After the exchange: one loud word that names the cause

- **Counter hit** *(ref)*: when you hit someone during the startup of their attack, "a giant message will appear on the screen, usually something like 'Counter!', to let you know that you beat them to the punch." Source: [infil.net, "Counter Hit"](https://glossary.infil.net/).
- **Reversal** *(ref)*: when a move comes out on the first possible frame, "most games will usually display a 'Reversal' message to indicate that you hit the timing correctly." Source: [infil.net, "Reversal"](https://glossary.infil.net/).
- **Punish Counter** *(ref)*: Street Fighter 6 makes hitting a recovering opponent "a universal system mechanic that juices up your punishes" with its own label. Source: [infil.net, "Punish Counter"](https://glossary.infil.net/).
- **Fire Emblem Engage, Break** *(press)*:
  - Winning the weapon triangle with a hit inflicts Break, and the opponent "cannot counterattack until after the next combat".
  - In the animation, "the enemy's weapon appeared to fly out of their hand." The triangle win has its own unmistakable visual.
  - Source: [Serenes Forest, summarising @FireEmblemJP](https://serenesforest.net/2022/10/24/fire-emblem-engage-weapon-triangle-break-info-via-twitter/), 2022-10-24.
- **Fantasy Strike** *(official)*:
  - It teaches its throw counter in one line: let go of the controls and "you'll automatically reverse an incoming throw with your Yomi Counter," which plays "a special animation."
  - Source: [Fantasy Strike, Controls](https://www.fantasystrike.com/controls).

## 4. Queuing orders ahead and repeating movement

- **Buffer windows** *(ref)*:
  - A buffer is "a period of time where a fighting game will accept the input for an attack. Then, if you input a move any time during that window, it will wait and apply it on the first possible frame after the window passes."
  - Buffers exist "so that players can feel more confident the moves they execute will come out."
  - Source: [infil.net, "Buffer Window"](https://glossary.infil.net/).
- **Celeste** *(dev)*:
  - "If you press and hold the jump button a short time before landing, you will jump on the exact frame that you land."
  - The general rule: "widening timing or positioning windows, so that everything is fudged a tiny bit in the player's favor."
  - Source: [Maddy Thorson, "Celeste & Forgiveness"](https://maddymakesgames.com/articles/celeste_and_forgiveness/index.html).
- **Generous beat window** *(dev)*:
  - Clark started NecroDancer with 20 % leeway: at 120 BPM, "you have to be within 100ms of the beat or your movement will fail." He then found that "it felt best at 100 percent!"
  - "Requiring accuracy is just frustrating."
  - The game also auto-calibrates. It slowly shifts the effective beat towards where a stressed player actually presses, by at most half a beat.
  - Source: [Clark, Game Developer](https://gamedeveloper.com/audio/game-design-deep-dive-finding-the-beat-in-i-crypt-of-the-necrodancer-i-).
- **Held direction auto-repeats, and can be charged in the gap** *(ref)*:
  - Tetris DAS is the behaviour "when the player holds the left or right key": one shift, a delay, then repeats.
  - Some games let the player "charge" DAS by holding the key during the entry delay between pieces, so the next piece starts moving as soon as it appears. Source: [TetrisWiki, DAS](https://tetris.wiki/DAS).
  - The same idea for rotation (IRS) applies a rotate held during the entry delay to the new piece. Source: [TetrisWiki, IRS](https://tetris.wiki/IRS).
- **Repeat until disturbed** *(official)*:
  - DCSS: Shift-direction "moves straight until something interesting is found (like a monster)". Source: [DCSS manual](https://github.com/crawl/crawl/blob/master/crawl-ref/docs/crawl_manual.rst).
  - Angband: Run moves "until you either have to make a 'choice' between two directions or you are disturbed", and any keypress stops it. Source: [Angband docs, Command Descriptions](https://angband.readthedocs.io/en/latest/command.html).
- **Fixed rhythm is optional in the NecroDancer spin-off** *(official)*:
  - Cadence of Hyrule offers a Fixed Beat Mode: "you can turn off the beats to move freely and play strategically."
  - Source: [Nintendo, "Need help saving Hyrule?"](https://play.nintendo.com/news-tips/tips-tricks/need-help-saving-hyrule/).
  - I found no first-party source on how Cadence or NecroDancer treat a *held* direction, so this note makes no claim about it.

## What does not transfer

- **Telegraphing opponents' choices** (Into the Breach, Slay the Spire): Joust Kidding's Plans are secret by design. Brode's point is that simultaneous choice exists for the mind games. Only telegraph what is already decided, such as Stagger, Facing, position, and your own Plan.
- **Simulation and replay** (Frozen Synapse): there is no time in a 1–2.5 s cycle.
- **Escalating rope** (Hearthstone): at 1–2.5 s the whole phase is the rope. The decided "urgent cue at Planning start" replaces escalation.
- **Turn-by-turn battle text** (Pokémon): too slow. Keep the idea of serial, named causes, but deliver each in one word or icon at the moment it lands.

## Implications for Joust Kidding

These are recommendations for the open tickets, not implementation.

### #63: Exchange-outcome legibility

- **One channel, one word, naming the cause.** Like "Counter!" and "Reversal", each exchange should end in a single named result tied to a triangle relationship: DISRUPTED (Fast Strike beat Heavy Strike), BLOCKED (Block beat Fast Strike), GUARD BREAK (Heavy Strike beat Block). The four overlapping outcome channels today work against this.
- **A signature visual and Audio Cue per triangle win.** Into the Breach found animation "a thousand times more effective" than text. Fire Emblem's Break flings the weapon. Each of the three wins should look and sound unlike the other two, so the triangle is learnt by watching it.
- **Serialize in Speed order.** The server already orders events on a Speed timeline. Present them so each cause lands visibly before the next, the way Pokémon resolves in Speed order and Diplomacy reads every order aloud. Badges must finish inside Resolution; today they last up to 1.8 s.
- **Print the triangle on the keys, not frame data.** As Pokémon BDSP puts "Super effective" under each move, the dock could show "beats Heavy · loses to Block" on each Action. This is public information, so it leaks nothing.
- **Telegraph only known futures.** Stagger is decided before Planning starts. Show it as an intent-style icon on the fighter, not as a decimal. That makes a Stagger loss "my own fault" in Ma's sense.
- **Name ties.** Yomi settles same-type attacks by "the faster one wins"; Joust Kidding's equivalent is Clash, which deserves its own word and look.

### #64: HUD

- **One timer, attached to the Plan display.** Marvel Snap's button doubles as the timer. Remove the second timer.
- **Always show the current Plan, including Hold.** Diplomacy's units hold by default, and Joust Kidding has no commit button. The Plan display (Action + direction, or "Hold") is the commit state, and it should update the instant a key is pressed. The decided quiet "next: …" for one-cycle-ahead input belongs on the same element.
- **Show resolution-relevant facts with tiny cues.** Snap marks reveal priority with a nameplate glow. Stagger, and perhaps Facing, can be marked on the fighter the same way, instead of in separate panels.
- **Fewer, louder channels.** Into the Breach traded "cool ideas" for clarity. The dev controls (bots, Pace, Restart) are a clear cut from the play screen.

### #58: Hold-to-walk

- **Treat the held direction like DAS charged during the entry delay.** Sample the held direction when the next Planning Phase begins, so a key held through Resolution takes effect at once, as charged DAS moves a new piece at once. Releasing the key then only stops the carry-over into the next cycle; it never edits the current Plan. That matches the proposal in #58.
- **Taps must still work.** That is the buffer lesson from fighting games and Celeste: a short press inside the window counts.
- **Decide the stop conditions, because that is where roguelike running puts its design.** DCSS and Angband stop at anything "interesting" or at a choice, and never keep bumping a wall. Prototype candidates: stop carrying the walk after a Bounce, at the Map edge, when hit, or when a rival comes adjacent. Compare that with "keep walking until released". Repeated Bounces into a fighter or the edge are what #58 fears will feel stuck.
- **Only the direction should carry.** None of the repeat mechanisms found repeats an attack. Angband says so outright: "a counted command doesn't work to attack another creature" ([Angband docs](https://angband.readthedocs.io/en/latest/command.html)). That supports "Q mid-walk strikes once, then walking resumes."

### #59: Phase lengths

- **Lock the cycle to the beat; NecroDancer runs at the same tempo.** At 120 BPM a beat is 500 ms, which is NecroDancer's own worked example. Clark found that everything happening on the beat "feel[s] much more unified". Recommend whole-beat phase lengths, with Planning starting on a downbeat so the urgent cue and the music agree.
- **Be generous, not precise.** Clark's window grew from 20 % to 100 % of the beat, because "requiring accuracy is just frustrating". Joust Kidding gets its equivalent from fixed-length phases, accepting input during Resolution for the next cycle, and the RTT grace. Tune by whether players feel late, not by an accuracy target.
- **Resolution length should fit one serialized read.** The slowest event lands at about 0.75 s. Two beats (1.0 s) leave about 0.25 s to read the last named outcome before the urgent cue. Test this against three beats (1.5 s) in the timing prototype.

## Sources

| Source | Trust | Used for |
|---|---|---|
| [Ryan Clark, "Finding the beat in Crypt of the NecroDancer"](https://gamedeveloper.com/audio/game-design-deep-dive-finding-the-beat-in-i-crypt-of-the-necrodancer-i-), Game Developer, 2014-09-17 | dev | beat window, everything on the beat, autocalibration |
| [David Sirlin, "Designing Yomi"](https://sirlin.net/articles/designing-yomi) | dev | RPS core, distinct payoffs, speed tie-break |
| [Game Developer, "Into the Breach dev on UI design"](https://gamedeveloper.com/design/-i-into-the-breach-i-dev-on-ui-design-sacrifice-cool-ideas-for-the-sake-of-clarity-every-time-), 2018-03-05 | dev quotes via press | clarity over cool ideas, animation over text |
| [Game Developer, "Road to the IGF: Into the Breach"](https://gamedeveloper.com/game-platforms/road-to-the-igf-subset-games-i-into-the-breach-i-), 2018-02-23 | dev | telegraphing, "your own fault" |
| [Maddy Thorson, "Celeste & Forgiveness"](https://maddymakesgames.com/articles/celeste_and_forgiveness/index.html) | dev | jump buffering, forgiving windows |
| [GamesBeat, Ben Brode interview](https://gamesbeat.com/ben-brode-bets-super-speed-will-make-marvel-snap-stand-out/), 2022-06-01 | dev quotes via press | why simultaneous turns, no waiting |
| [Game Developer, "Frozen Synapse Prime: our recreation"](https://www.gamedeveloper.com/business/frozen-synapse-prime-our-recreation-and-some-of-the-challenges), 2014-10-24 | dev | timebar replay, quick planning |
| [Diplomacy Quick Start Rules](https://renegadegamestudios.com/content/File%20Storage%20for%20site/Rulebooks/Diplomacy/DiplomacyRGS_QuickStartRules_lo.pdf), Renegade / Hasbro, 2023 | official | secret orders, read aloud, default hold, bounce |
| [Pokémon BDSP Trainer's Guide, Battling](https://diamondpearl.pokemon.com/en-us/trainersguide/fundamentals/battling/) | official | Speed order, effectiveness labels, Cancel |
| [Frozen Synapse on Steam](https://store.steampowered.com/app/98200/Frozen_Synapse/) | official | plan, test, Prime |
| [Fantasy Strike, Controls](https://www.fantasystrike.com/controls) | official | Yomi Counter teaching line |
| [Nintendo, Cadence of Hyrule tips](https://play.nintendo.com/news-tips/tips-tricks/need-help-saving-hyrule/) | official | Fixed Beat Mode |
| [DCSS manual](https://github.com/crawl/crawl/blob/master/crawl-ref/docs/crawl_manual.rst) | official | Shift-direction run |
| [Angband docs, Command Descriptions](https://angband.readthedocs.io/en/latest/command.html) | official | Run, disturb, counted commands |
| [Game Developer, Marvel Snap simultaneous turns](https://www.gamedeveloper.com/game-platforms/designers-don-t-sleep-on-marvel-snap-s-simultaneous-turns), 2022-10-20 | press | button doubles as timer |
| [Shacknews, Marvel Snap priority](https://shacknews.com/article/137355/marvel-snap-priority-explained), 2023-10-10 | press | reveal priority, nameplate glow |
| [Serenes Forest, Engage Break](https://serenesforest.net/2022/10/24/fire-emblem-engage-weapon-triangle-break-info-via-twitter/), 2022-10-24 | press (summarising official tweets) | Break's weapon-flies visual |
| [infil.net Fighting Game Glossary](https://glossary.infil.net/) | ref | Counter Hit, Reversal, Punish Counter, RPS, Buffer Window |
| [Hearthstone Wiki, Gameplay](https://hearthstone.wiki.gg/wiki/Gameplay) | ref | 75 s turn, rope in last ~20 s |
| [Slay the Spire Wiki, Intent](https://slaythespire.wiki.gg/wiki/Intent) | ref | intent icon categories |
| [TetrisWiki, DAS](https://tetris.wiki/DAS) and [IRS](https://tetris.wiki/IRS) | ref | auto-repeat, charging during entry delay |
| [Wikipedia, Frozen Synapse](https://en.wikipedia.org/wiki/Frozen_Synapse) | ref | ~5 s turns, enemy-order simulation, turn review |
| [Victory Road, Pokémon regulations](https://victoryroad.pro/champions-regulations/) | ref | 45 s Move Time, 7 min Your Time |

**Looked for but not used:**
- Divekick: no first-party design source found.
- Masahiro Sakurai on input buffering: no episode on the topic found.
- The Street Fighter 6 official system pages: 403 to automated fetch.
- Bulbapedia: Cloudflare-blocked.
- The Into the Breach GDC 2019 postmortem: the video is behind the GDC Vault paywall.
- Ars Technica's Slay the Spire *War Stories*: blocked to my fetcher.
