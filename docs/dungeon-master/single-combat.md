# Single Combat in the Session Log

> The notation and the rules model live in the parser and in
> `lib/domains/session-log/single-combat.ts`; the session log's drawer plays a
> contest as described in [In the drawer](#in-the-drawer).

Book of Blades (Kobold Press, _Tales of the Valiant_) resolves a duel, a
wrestling match, a joust or a trial by combat with its **Single Combat** rules
instead of an ordinary fight. The vault describes them in
`tales-of-the-valiant/topics/new-ways-to-fight/Single Combat.md`.

A session log opens such a fight the way it opens any other, with a
`[COMBAT]` marker — the marker just says which contest it is:

```
[Init: Talon d20+[[Initiative]]=14; Sir Brannoc d20+[[Initiative]]=9]
[COMBAT: duel to 3 hits]
T1
…
[/COMBAT]
=> Talon wins the duel, 3–1. Sir Brannoc drops to 0 HP, stable.
```

Plain `[COMBAT]` and `[COMBAT: <map>]` are unchanged.

## The marker

```
[COMBAT: <contest>[, <term>]… [| <map>]]
```

| You write                              | It means                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `[COMBAT: single combat]`              | The base rules: 3 rounds, 1 point a hit, most points wins                                  |
| `[COMBAT: duel]`                       | A standard duel to 3 hits                                                                  |
| `[COMBAT: duel to 5 hits]`             | A standard duel to 5 hits (`to first blood` is `to 1 hit`)                                 |
| `[COMBAT: ranged duel]`                | One opposed shot each; the highest roll that hits wins                                     |
| `[COMBAT: wrestling]`                  | No points: a pin held when a round starts wins                                             |
| `[COMBAT: joust]`                      | Three passes; a hit by 5 or more scores 3; a critical hit forces an unseat save            |
| `[COMBAT: trial]`                      | Trial by combat: scored as the base rules, the judge's table on top, and the judge ends it |
| `[COMBAT: duel, 5 rounds]`             | Any contest, its round limit changed                                                       |
| `[COMBAT: wrestling, no limit]`        | Any contest, without a round limit                                                         |
| `[COMBAT: duel, lethal]`               | The loser is not set to 0 HP, stable: damage counts as usual                               |
| `[COMBAT: joust \| [[Tourney Lists]]]` | A contest on a battle map: the map after a `\|`                                            |

The contest is matched by its first words, any case (`Duel`, `single`,
`single combat`, `ranged duel`, `wrestle`/`wrestling`, `joust`/`jousting`,
`trial`/`trial by combat`). Anything that is not a contest is a map, as
before: `[COMBAT: Clearing]` still means the map `Clearing`. A map that happens
to be called like a contest is written after the bar: `[COMBAT: | Duel]`.

The terms after a comma:

- `to N hits` (`to 1 hit`, `to first blood`) — the hits that win a duel.
- `N rounds` / `N passes` — the set number of rounds (a joust's passes).
- `no limit` — no set number: it ends by its own win condition, or when the GM ends it.
- `lethal` — declared at the start; the loser keeps whatever HP the hits left.

## What changes inside a contest

The table's words stay as they are: **`T#` is a pass through the order** (the
rules' _round_) and `R(Name)` a creature's slot in it.

### Initiative, rolled each round

Each `T#` starts a round with **no order**: everyone rolls again, and the
`[Init:]` written under it is that round's order.

```
T2
[Init: Sir Brannoc d20+[[Initiative]]=17; Talon d20+[[Initiative]]=6]
R(Sir Brannoc)
```

Until that `[Init:]` is written, the round's order is unknown (the tracker
asks for the roll rather than carrying the last round's order over).

### One attack a round, and the defender's answer

Each combatant makes one attack roll in their slot. When it is a natural 1, or
misses by 5 or more, the **defender may attack at once** — written as their
action inside the attacker's slot, which takes no turn:

```
R(Talon)
@(Talon) Rapier → Sir Brannoc
d: Attack | d20+5=9 vs AC 16 ->          ← misses by 7
@(Sir Brannoc) Longsword → Talon          ← the defender's attack
d: Attack | d20+6=19 vs AC 15 ->
```

At most two attacks are made in a round by one creature (its own and one
answer). A ranged duel has no answer: there is only the one shot.

### Cheating

Once a round, after the attack roll and before its result, the attacker may
cheat: a `Cheat` roll under the attack replaces it.

```
@(Talon) Rapier → Sir Brannoc
d: Attack | d20+5=12 vs AC 16
d: Cheat | d20+5=18 vs AC 16 ->
```

The cheat is **caught** on a natural 1, or when the new roll misses or beats
the AC by more than 5. A caught cheater cannot cheat again this contest, and
the opponent's next attack against them has advantage. (A joust's 3-point hit
can't be scored by cheating without being caught: that's the same rule.)

### The tally — points where HP would be

Each hit scores. The tally is counted from the log: nothing new to write.

| Contest             | A hit scores                           | Also                                                                 |
| ------------------- | -------------------------------------- | -------------------------------------------------------------------- |
| single combat, duel | 1                                      |                                                                      |
| ranged duel         | —                                      | the highest hitting roll wins                                        |
| wrestling           | —                                      | the attacker picks grapple, throw, counter or pin (`[F:…\|+pinned]`) |
| joust               | 1; 3 when it beats the AC by 5 or more | a critical hit: STR save, DC 10 + damage, or unseated                |
| trial               | 1                                      | the judge's table: a natural 1 −1, a natural 20 +1                   |

A score the log can't see — a judge's ruling, a correction — is written with
the target's tag: `[PC:Talon|Pts+2]`, `[F:Sir Brannoc|Pts-1]`.

### The round limit, and a tie

The default is 3 rounds (a joust's 3 passes). When the last one ends tied, the
contest goes on a round at a time, until someone leads when a round ends.

- Each combatant can fight **as many extra rounds as their CON modifier
  (at least 1)**. When a round ends and one can fight no longer, they fall
  unconscious and the other wins; if both are spent at once, it is a draw.
- A joust instead rides up to **3 more passes**, then it is a draw.

A duel to N hits ends as soon as someone reaches N; it, wrestling and a trial
have no round limit unless one is written (`duel to 3 hits, 5 rounds`). A
ranged duel is its one round.

### How it ends

| Contest        | Ends when                                     | The winner                                    |
| -------------- | --------------------------------------------- | --------------------------------------------- |
| single combat  | the set rounds (and any tie-break) are over   | most points                                   |
| duel to N hits | someone reaches N hits                        | who reached N                                 |
| ranged duel    | both have shot                                | the highest roll that hit; no hits, no winner |
| wrestling      | a round starts with one combatant pinned      | the pinner                                    |
| joust          | the passes are ridden, or someone is unseated | the unseater, else most points                |
| trial          | the judge ends it (`[/COMBAT]`)               | most points, unless the judge says otherwise  |

The loser drops to **0 HP, unconscious but stable** — unless the contest was
declared `lethal`, or it was a ranged duel (both shots deal their damage).

The `[/COMBAT]` is followed by its result line:

```
[/COMBAT]
=> Talon wins the duel, 3–1. Sir Brannoc drops to 0 HP, stable. [F:Sir Brannoc|HP 0|+stable]
```

A draw: `=> The joust is a draw, 4–4.`

## Starting one

A GM card of `kind: start-combat` with a `contest:` opens a single combat. Its
popup is Start Combat's, with a **Contest** field to choose the kind and write
its terms (`duel to 3 hits`, `joust`, `wrestling, no limit`):

```yaml
cards:
  - name: Start Single Combat
    kind: start-combat
    contest: duel
    stack: combat
    emits: []
```

The vault's `Single Combat Contest` GM tool has one.

## In the drawer

While a contest is open, the session log's drawer plays it:

- **The tally on the faces.** Where a face shows its hit points, a contestant
  shows pips toward the hits that win (`duel to 3 hits`: ●○○). A contest with
  no target shows the points as a number (`2 pts`). In wrestling, a pinned
  contestant carries a red _pinned_ chip.
- **Initiative each round.** Next Turn rolls for everyone and writes the round
  with the new order: `T2` and
  `[Init: Talon d20+[[Initiative]]=17; Sir Brannoc d20+[[Initiative]]=6]`. Its
  preview shows the rolls before it is played, and the lines can be edited in
  the note afterwards (dice rolled at the table, say).
- **The defender's answer.** After a natural 1 or a miss by 5 or more, the
  drawer turns to the defender. Their attack cards glow and are labelled
  _Answer_, aimed back at whoever missed. Playing one writes it straight after
  the miss, inside the attacker's slot.
- **The end.** Once a win condition triggers, the drawer turns to the GM and
  End Combat glows, labelled _End_. It is pre-filled with the result line
  (`=> Talon wins the duel, 3–1. Sir Brannoc drops to 0 HP, stable. [F:Sir Brannoc|HP 0|+stable]`);
  the GM plays it to save it.
- **XP.** A contest awards XP like any fight, lethal or not: every foe's worth,
  shared by the party members who fought. A contest fought off the battle map
  counts its contestants.
- **A trial** scores the hits plus the judge's table; **a duel** has no round
  limit unless one is written (`duel, 3 rounds`).
