# Requirements Document

## Introduction

Ghost Duel is a Loupe app in `apps/ghost-duel/`. The ghosts are visible only through the phones. The big screen is the referee: it shows a dark hall with candles, the scoreboard bar and the effect of each shot, but it draws no ghost. Each phone is the window where the ghosts appear: it draws every live ghost glued to the screen in perspective, aims its own crosshair at them and shoots. Phones compete: the first shot on a ghost, by the shared clock, wins that ghost. The app lists the Features `clock`, `thumb`, `aim`, `language`, `zoom` and `numbers`, and imports only `lib/index.js`.

The Screen_Page keeps the ghosts in its state, moves them by the shared clock and resolves the shots. It sends the ghosts' data to the phones, and each phone computes the positions locally from the shared clock.

The game is played in rounds. The first round starts when the first phone joins. Scores reset at the start of each round. After each round the screen shows a results card, including the winner of that round, for 12 seconds, and then the next round starts if at least one phone is in the room; otherwise the card stays until a phone joins. The **R** or **Enter** key on the screen starts a new round at once, in any phase.

Scene and hall:
- The App's scene is 1600 x 900 scene units.
- Ghosts live in the Hall, the area x 200 to 1400 and y 190 to 720.

Ghost rules:
- Exactly four ghosts are alive or scheduled at any time during a round, except in its last 2.5 seconds, when no new ghost is created.
- A normal ghost lives 7 to 11 seconds, is worth 1 point, and has a size factor of 0.85 to 1.15 and slow sway.
- A golden ghost has a share of about 22% of spawns, a size factor of 0.62, a faster sway, lives 5 to 7 seconds, and is worth 3 points. On a phone it is drawn gold with a small crown.
- A ghost that expires or is hit is replaced within about 1.2 seconds.
- A ghost floats: it does not move in straight lines and does not bounce. It sways around a centre point with sine waves, and fades in and out.

Ghost motion rules:
- Each ghost has a centre (cx, cy), amplitudes ax and ay, angular speeds wx and wy, and phases px and py.
- At `a` seconds after the ghost appears, its position is `x = cx + ax*sin(a*wx + px)` and `y = cy + ay*sin(a*wy + py) + 7*sin(3.1*a + px)`.
- ax is from 80 to 280 and ay is from 40 to 150. The centre is chosen so that the whole sway, including the 7-unit extra wobble in y, stays inside the Hall.
- Normal ghosts have wx from 0.5 to 1.2 and wy from 0.6 to 1.4 rad/s. Golden ghosts have wx from 1.5 to 2.2 and wy from 1.8 to 2.6 rad/s.
- A ghost fades in over its first 0.6 s and fades out over its last 0.6 s, and faces the way it is moving, given by the sign of its horizontal velocity.
- The hit radius of a ghost is 64 scene units times its size factor.

Shot resolution rules:
- Shots are stamped with the shared clock time.
- Shots on the same ghost that fall inside a resolution window of about 150 ms are ordered by clock time, and the earliest wins.
- A tie on clock time is broken by the lower phone id.
- Each ghost is awarded once.

Screen display rules:
- The Screen_Page draws a dark hall with candles and a bar across the top. The bar holds the title, the two aim mode buttons (clicked, or the **C** key), the time left in the middle (red in the last 10 seconds) and each player's name and points in the player's Phone_Colour.
- A miss shows as a small ring in the shooter's colour that grows and fades. A hit shows as a burst in the shooter's colour with "+N <name>" rising above it. A golden ghost hit also flashes the whole screen briefly.
- During the countdown the Screen_Page shows 3, 2, 1, GO! and the line "The ghosts only show up on your phone". With no players it shows "Scan the code to join the duel".
- At the end of a round the Screen_Page shows a results card with the title "<name> wins!", "A draw!" or "Round over", a table with player, ghosts, accuracy and points, and the line "Next round in a few seconds · R to start now". The **R** key starts the next round at once.
- Accuracy is hits divided by shots, shown as a whole-number percentage. A phone with 0 shots shows "–" (en dash).

Phone display rules:
- Each Phone draws every live ghost glued to the screen in perspective, over a faint blue tint on the screen area.
- Each Phone draws its own crosshair only. In Aim mode the crosshair is the centre of the phone. In Arrows mode the crosshair is glued to the screen and moved by the pad. The crosshair turns red while it is over a ghost.
- When a ghost is won, the phone shows "+N" at that spot if the phone won it, or "stolen!" in the winner's colour if another phone did. The phone's own hits also vibrate it and play a sound (sound starts off, so the sound stays silent until the player turns it on).
- Each Phone shows a chip at the top with its colour, its name, its points and the time left, a short white flash on each shot, and at the end of a round a banner with "You win!", "You lose" or "A draw!" and the scores.

Assumptions made where the brief is silent: the round length is a constant of 60 seconds (`ROUND_SECONDS`), and all the numbers above are named constants in the pure logic so they can be changed without touching the requirements. The screen text stays in English. The phone's own texts go through the `language` Feature, in English and Spanish. The results title follows this rule: a single top scorer wins, tied top scorers (including everyone at 0 points) give "A draw!", and "Round over" is used only when the room has no players. The phone banner reads "A draw!" on every phone when the top score is tied, "You win!" on the single top scorer's phone and "You lose" on the others; with no players no banner is shown. A phone that leaves the room is removed from the scoreboard; if it joins again it starts at 0. A shot that is a Hit but loses the race for its ghost shows as a miss ring on the screen. The exact look, texts and timings of both pages are in Requirements 17 and 18, and their numbers are named constants in the pure logic.

All game rules live in pure modules inside `apps/ghost-duel/` that run in Node with no browser globals, so they can be tested directly.

## Glossary

- **Ghost_Duel_App**: The Loupe app in `apps/ghost-duel/` that satisfies the app contract (`id`, `scene`, `screen`, `lens`, `features`).
- **Game_Logic**: The pure modules inside `apps/ghost-duel/` that hold ghost, shot, scoring, round, results and effect rules, with no browser globals and no imports other than `lib/index.js` or sibling files.
- **Screen_Page**: The big screen page. It is the referee: it runs the authoritative game state, keeps the Ghosts and moves them by the Clock, resolves shots, draws the hall, the top bar, the Shot_Effects, the countdown and the results card. It draws no Ghost.
- **Lens_Page**: The phone page. It is the window where the Ghosts appear: it draws every live Ghost glued to the screen, the phone's own crosshair, the chip, the Won_Ghost_Marks, the shot flash and the end-of-round banner, and it has the fire button.
- **Phone**: A player's device joined to the room, identified by a phone id.
- **Phone_Colour**: The colour the library assigns to a Phone (`phoneColor(phoneId)`).
- **Player_Name**: The name a player types on the Phone, or the fallback `Player N`, where N is the Phone's number (1, 2, ...).
- **Clock**: The `clock` Feature, which gives the Screen_Page and every Phone one shared time in milliseconds.
- **Clock_Time**: A time in milliseconds on the shared clock.
- **Scene**: The App's scene, 1600 x 900 scene units.
- **Hall**: The part of the Scene where ghosts live, x from 200 to 1400 and y from 190 to 720.
- **Ghost**: A game target with an id, a kind, a spawn Clock_Time, a lifetime, a sway centre (cx, cy), amplitudes (ax, ay), angular speeds (wx, wy), phases (px, py) and a size factor. A Ghost is visible only on Lens_Pages.
- **Age**: The time in seconds from a Ghost's spawn Clock_Time to a given Clock_Time.
- **Sway_Position**: The position of a Ghost at Age `a`, given by `x = cx + ax*sin(a*wx + px)` and `y = cy + ay*sin(a*wy + py) + 7*sin(3.1*a + px)`.
- **Normal_Ghost**: A Ghost of kind `normal`, worth 1 point.
- **Golden_Ghost**: A Ghost of kind `golden`, worth 3 points, drawn on a Lens_Page in gold with a small crown.
- **Ghost_Count**: The number of Ghosts alive or scheduled at a Clock_Time, equal to 4 during a Round except in its last 2.5 seconds.
- **Alive**: A Ghost is Alive at Clock_Time `t` when `spawn <= t < spawn + lifetime` and it has not been awarded.
- **Size_Factor**: The scale of a Ghost. For a Normal_Ghost it is from 0.85 to 1.15. For a Golden_Ghost it is 0.62.
- **Base_Radius**: 64 scene units.
- **Hit_Radius**: The radius of a Ghost's hit circle, equal to the Base_Radius times the Ghost's Size_Factor.
- **Fade_Alpha**: The opacity of a Ghost from 0 to 1. It rises from 0 to 1 over the Ghost's first 0.6 s, stays at 1, and falls from 1 to 0 over the Ghost's last 0.6 s.
- **Facing**: The side a Ghost looks toward, `right` when its horizontal velocity is positive or zero and `left` when it is negative.
- **Shot**: A message from a Phone with its phone id, the aim point in scene coordinates and the Clock_Time of the trigger press.
- **Hit**: A Shot whose aim point lies inside the Hit_Radius circle of an Alive Ghost at the Shot's Clock_Time.
- **Resolution_Window**: A period of 150 ms, counted from the earliest pending Hit on a Ghost, during which the Screen_Page waits for other Hits on that Ghost before awarding it.
- **Round**: A period of `ROUND_SECONDS` seconds in which Ghosts spawn and Phones score.
- **Results_Period**: The 12 seconds after a Round ends, in which the Screen_Page shows the Results_Card.
- **Score**: The points a Phone has collected in the current Round.
- **Shot_Count**: The number of Shots a Phone fired in the current Round and that the Game_Logic accepted (Shots during the countdown and the Results_Period are not accepted).
- **Hit_Count**: The number of accepted Shots of a Phone in the current Round that are Hits.
- **Scoreboard**: The list of rows, one per Phone, each holding Player_Name, Score, Hit_Count and Shot_Count and the Phone_Colour. The top bar of the Screen_Page draws the Player_Name and the Score of each row.
- **Round_Winner**: The Phone with the highest Score at the end of a Round, or all Phones sharing that Score when there is a tie, including a tie with every Score at 0. The set is empty only when there are no Phones.
- **Accuracy**: For a Phone, the Hit_Count divided by the Shot_Count, shown as a whole-number percentage rounded to the nearest integer. When the Shot_Count is 0, the Accuracy is shown as `–` (en dash).
- **Results_Summary**: The pure result of a finished Round: a title (`"<name> wins!"` when exactly one Phone has the highest Score, `"A draw!"` when two or more Phones share the highest Score, including every Score at 0, or `"Round over"` only when there are no Phones) and one row per Phone with Player_Name, Ghosts (the Hit_Count), Accuracy and Score.
- **Results_Card**: The card the Screen_Page draws during the Results_Period from the Results_Summary, with the line "Next round in a few seconds · R to start now".
- **Top_Bar**: The bar across the top of the Screen_Page with the title, the two Aim_Mode buttons, the time left and each player's Player_Name and Score in the Phone_Colour.
- **Time_Left**: The whole seconds left in the running Round, rounded up.
- **Urgent_Timer**: The state of the Time_Left in which it is drawn in red: the last 10 seconds of the running Round.
- **Shot_Effect**: What the Screen_Page draws for a resolved Shot. It is a `miss` (a small ring in the shooter's colour at the aim point that grows and fades), or a `hit` (a burst in the shooter's colour at the awarded Ghost's position with "+N <name>" rising above it, where N is the Ghost's points). A `hit` on a Golden_Ghost also carries a brief full-screen flash.
- **Crosshair_Point**: The point in scene coordinates where a Phone's own crosshair is. In Aim mode it is the scene point under the centre of the phone's view. In Arrows mode it is a point glued to the screen and moved by the pad.
- **Crosshair_State**: `over` when the Crosshair_Point lies inside the Hit_Radius circle of at least one Alive Ghost at the current Clock_Time, otherwise `off`. The crosshair is drawn red in the state `over`.
- **Won_Ghost_Mark**: What a Lens_Page shows at the spot of a won Ghost: `+N` when that Phone won it, or `stolen!` in the winner's Phone_Colour when another Phone won it.
- **Banner_Outcome**: What a Lens_Page shows at the end of a Round: `draw` ("A draw!") on every Phone when two or more Phones share the highest Score, including every Score at 0; otherwise `win` ("You win!") for the Phone that alone has the highest Score and `lose` ("You lose") for every other Phone. It is not defined when there are no Phones, because no banner is shown.
- **Blue_Tint**: A faint blue fill over the screen area that a Lens_Page draws under the Ghosts.
- **Spawn_Seed**: An integer seed that makes Ghost generation deterministic.
- **Aim_Mode**: How a Phone's crosshair is controlled, either aimed by the phone (Aim) or steered with arrow buttons (Arrows). The Screen_Page chooses it.
- **Language_Feature**: The `language` Feature, where each Phone picks the language it reads in.
- **Aim_Feature**: The `aim` Feature, which gives each Phone a crosshair aimed by the phone or steered with arrow buttons.
- **Thumb_Feature**: The `thumb` Feature, which places the Phone's buttons within thumb reach.

## Requirements

### Requirement 1: App contract and features

**User Story:** As an app author, I want Ghost Duel to be a valid Loupe app that uses the clock, thumb, aim, language, zoom and numbers Features, so that it runs on the template without changes to the library.

#### Acceptance Criteria

1. THE Ghost_Duel_App SHALL export one module with the fields `id`, `scene`, `screen`, `lens` and `features` that passes the library's app contract validation.
2. THE Ghost_Duel_App SHALL list exactly the Features `clock`, `thumb`, `aim` (with `modes: ['phone']`, so the screen picks the Aim_Mode, and `crosshair: false`, so the app draws its own crosshair), `language`, `zoom` and `numbers` in its `features` field; `zoom` and `numbers` give every phone the Freeze and Zoom tools and the numbers panel.
3. THE Ghost_Duel_App SHALL import only from `lib/index.js` for library access.
4. WHEN the Ghost_Duel_App module is imported in the browser, THE Ghost_Duel_App SHALL start no work until the library calls into the module.
5. THE Game_Logic SHALL run in Node with no browser globals.
6. THE Ghost_Duel_App SHALL send its room messages on the app's own channel and the Feature channels given by the library.
7. THE Ghost_Duel_App SHALL declare a Scene of 1600 x 900 scene units.

### Requirement 2: Ghost motion

**User Story:** As a player, I want ghosts to float smoothly and be in the same place for everybody, so that I can aim at what I see.

#### Acceptance Criteria

1. THE Game_Logic SHALL compute the position of a Ghost as a pure function of the Ghost's data and a Clock_Time.
2. WHEN a Ghost has Age `a`, THE Game_Logic SHALL return the Sway_Position of that Ghost for `a`.
3. THE Game_Logic SHALL return the same position for the same Ghost and Clock_Time on the Screen_Page and on every Phone.
4. WHEN the Game_Logic creates a Ghost, THE Game_Logic SHALL choose ax from 80 to 280 and ay from 40 to 150 scene units.
5. WHEN the Game_Logic creates a Ghost, THE Game_Logic SHALL choose the sway centre so that every Sway_Position of that Ghost, including the 7-unit extra wobble in y, lies inside the Hall.
6. WHEN the Game_Logic creates a Normal_Ghost, THE Game_Logic SHALL choose wx from 0.5 to 1.2 rad/s and wy from 0.6 to 1.4 rad/s.
7. WHEN the Game_Logic creates a Golden_Ghost, THE Game_Logic SHALL choose wx from 1.5 to 2.2 rad/s and wy from 1.8 to 2.6 rad/s.
8. THE Game_Logic SHALL choose the phases px and py of a Ghost from the Spawn_Seed sequence.

### Requirement 3: Ghost lifetimes

**User Story:** As a player, I want ghosts to disappear after a while, so that the field keeps changing.

#### Acceptance Criteria

1. WHEN the Game_Logic creates a Normal_Ghost, THE Game_Logic SHALL set its lifetime to a value from 7000 ms to 11000 ms inclusive.
2. WHEN the Game_Logic creates a Golden_Ghost, THE Game_Logic SHALL set its lifetime to a value from 5000 ms to 7000 ms inclusive.
3. WHILE the Clock_Time is at least the spawn Clock_Time and less than the spawn Clock_Time plus the lifetime, THE Game_Logic SHALL report the Ghost as Alive, unless the Ghost has been awarded.
4. WHEN the Clock_Time reaches the spawn Clock_Time plus the lifetime, THE Game_Logic SHALL report the Ghost as expired.

### Requirement 4: Respawn and ghost count

**User Story:** As a player, I want four ghosts on the field at all times, so that there is always something to shoot.

#### Acceptance Criteria

1. WHEN a Round starts, THE Screen_Page SHALL create four Ghosts.
2. WHEN a Ghost expires or is awarded, THE Game_Logic SHALL schedule one replacement Ghost with a spawn Clock_Time from 0 ms to 1200 ms after that event.
3. WHILE a Round is running and more than 2500 ms of it are left, THE Game_Logic SHALL keep the Ghost_Count at 4 at every Clock_Time, counting Ghosts that are Alive and Ghosts scheduled to spawn.
5. WHILE 2500 ms or less of the running Round are left, THE Game_Logic SHALL create no new Ghost.
4. WHEN the Game_Logic is given the same Spawn_Seed, THE Game_Logic SHALL create the same sequence of Ghosts.

### Requirement 5: Golden ghosts, size and hit radius

**User Story:** As a player, I want rare, fast, small golden ghosts worth more points, so that there is a risk and reward choice.

#### Acceptance Criteria

1. WHEN the Game_Logic creates a Ghost, THE Game_Logic SHALL choose the kind `golden` with a probability of 0.22 and the kind `normal` otherwise.
2. WHEN the Game_Logic creates a large number of Ghosts from varied Spawn_Seeds, THE Game_Logic SHALL produce a share of Golden_Ghosts from 18% to 26%.
3. WHEN the Game_Logic creates a Normal_Ghost, THE Game_Logic SHALL set its Size_Factor to a value from 0.85 to 1.15.
4. WHEN the Game_Logic creates a Golden_Ghost, THE Game_Logic SHALL set its Size_Factor to 0.62.
5. THE Game_Logic SHALL set the Hit_Radius of every Ghost to 64 scene units times the Ghost's Size_Factor.
6. THE Game_Logic SHALL value a Golden_Ghost at 3 points and a Normal_Ghost at 1 point.

### Requirement 6: Hit test

**User Story:** As a player, I want a shot to count only when my crosshair is on a ghost, so that aiming matters.

#### Acceptance Criteria

1. WHEN a Shot's aim point is at a distance from the Ghost's position at the Shot's Clock_Time that is less than or equal to the Ghost's Hit_Radius, THE Game_Logic SHALL classify the Shot as a Hit.
2. WHEN a Shot's aim point is at a distance from the Ghost's position at the Shot's Clock_Time that is greater than the Ghost's Hit_Radius, THE Game_Logic SHALL classify the Shot as a miss.
3. WHEN the Shot's Clock_Time is outside the Ghost's Alive interval, THE Game_Logic SHALL classify the Shot as a miss for that Ghost.
4. WHEN a Shot's aim point lies inside the Hit_Radius circles of two Alive Ghosts, THE Game_Logic SHALL assign the Shot to the Ghost whose position is nearest, and to the lower Ghost id when the distances are equal.
5. IF a Shot's fields are not finite numbers, THEN THE Game_Logic SHALL classify the Shot as a miss.

### Requirement 7: First hit wins

**User Story:** As a player, I want the fastest shot to win the ghost even if the network delivers messages out of order, so that the duel is fair.

#### Acceptance Criteria

1. WHEN the Screen_Page receives the first Hit on an Alive Ghost, THE Screen_Page SHALL keep the Hit pending for one Resolution_Window before awarding the Ghost.
2. WHEN the Resolution_Window closes, THE Game_Logic SHALL award the Ghost to the Phone whose pending Hit has the earliest Clock_Time.
3. IF two pending Hits on a Ghost have the same Clock_Time, THEN THE Game_Logic SHALL award the Ghost to the Phone with the lower phone id.
4. THE Game_Logic SHALL award each Ghost at most once.
5. WHEN a Hit on an already awarded Ghost arrives, THE Game_Logic SHALL ignore the Hit.
6. THE Game_Logic SHALL give the same award result for the same set of Hits regardless of the order in which the Hits arrive.
7. IF a Hit arrives after the Resolution_Window of its Ghost has closed, THEN THE Game_Logic SHALL ignore the Hit.
8. THE Game_Logic SHALL use the Clock_Time carried in the Shot, and not the arrival time, to order Hits.

### Requirement 8: Scoring

**User Story:** As a player, I want my points to match the ghosts I won, so that the ranking is trustworthy.

#### Acceptance Criteria

1. WHEN a Ghost is awarded to a Phone, THE Game_Logic SHALL add the Ghost's points to that Phone's Score.
2. THE Game_Logic SHALL keep the Score of each Phone equal to the sum of the points of the Ghosts awarded to that Phone in the current Round.
3. WHEN a Ghost is awarded, THE Game_Logic SHALL leave the Scores of the other Phones unchanged.
4. WHEN a Phone has not won any Ghost in the current Round, THE Game_Logic SHALL report a Score of 0 for that Phone.
5. THE Game_Logic SHALL report the sum of all Scores as equal to the sum of the points of all awarded Ghosts.
6. WHEN the Game_Logic accepts a Shot from a Phone, THE Game_Logic SHALL add 1 to that Phone's Shot_Count.
7. WHEN a Ghost is awarded to a Phone, THE Game_Logic SHALL add 1 to the Hit_Count of that Phone, so the Hit_Count is the number of Ghosts it won.
8. THE Game_Logic SHALL keep the Hit_Count of each Phone less than or equal to its Shot_Count.

### Requirement 9: Rounds and results

**User Story:** As a player, I want rounds with a clear winner, so that each round feels like a separate match.

#### Acceptance Criteria

1. WHEN a Round starts, THE Game_Logic SHALL set every Score, Hit_Count and Shot_Count to 0.
2. WHILE a Round is running, THE Screen_Page SHALL show each Phone's Player_Name and Score in the Top_Bar.
3. WHEN `ROUND_SECONDS` seconds have passed since the countdown ended, THE Game_Logic SHALL end the Round and start the Results_Period.
4. WHILE the Results_Period is running, THE Screen_Page SHALL show the Results_Card built from the final values of the finished Round.
5. WHILE the Results_Period is running, THE Game_Logic SHALL ignore Shots, leaving every Score, Hit_Count and Shot_Count unchanged.
6. WHEN the Results_Period has lasted 12 seconds and at least one Phone is in the room, THE Game_Logic SHALL start the next Round; while no Phone is in the room, THE Screen_Page SHALL keep showing the Results_Card and start the next Round as soon as a Phone joins.
7. WHEN two or more Phones share the highest Score, THE Game_Logic SHALL report all of them as Round_Winner.
8. IF there are no Phones at the end of a Round, THEN THE Game_Logic SHALL report an empty Round_Winner set.
9. THE Game_Logic SHALL decide the Round phase (countdown, running or results) as a pure function of the Round start Clock_Time and the current Clock_Time.
10. WHEN a Round starts, THE Game_Logic SHALL start with a countdown of 3 seconds before Ghosts can be shot, and SHALL ignore Shots during the countdown, leaving every Score, Hit_Count and Shot_Count unchanged.
11. WHEN a person presses the **R** key or the **Enter** key on the Screen_Page, in any phase, THE Screen_Page SHALL start a new Round at once.
12. WHILE no Round has started, THE Game_Logic SHALL report the phase `waiting`, and WHEN the first Phone joins, THE Screen_Page SHALL start the first Round.

### Requirement 10: Phones joining and leaving

**User Story:** As a player, I want to join at any moment and play right away, so that I do not wait for the next round.

#### Acceptance Criteria

1. WHEN a Phone joins during a Round, THE Game_Logic SHALL let that Phone shoot at once with a Score of 0.
2. WHEN a Phone joins during the Results_Period, THE Screen_Page SHALL show that Phone in the Results_Card with a Score of 0.
3. WHEN a Phone leaves the room, THE Game_Logic SHALL remove that Phone's Scoreboard row at once.
4. WHEN a Phone joins, including a Phone that joined before, THE Game_Logic SHALL give it a Score, Hit_Count and Shot_Count of 0 and the lowest Phone number that no Phone in the room uses.
5. WHEN a Phone joins, THE Screen_Page SHALL send that Phone the current game state, containing the Round phase, the Round start Clock_Time, the Aim_Mode, the live Ghosts with their data and the Scores.
6. WHEN the Screen_Page creates a Ghost, THE Screen_Page SHALL send the Ghost's data to every Phone.
7. WHEN the Screen_Page awards a Ghost, THE Screen_Page SHALL send every Phone the Ghost id, the winning phone id, the points and the Ghost's position at the award.

### Requirement 11: Phone controls

**User Story:** As a player, I want to aim with my phone and shoot with a button under my thumb, so that I can play one-handed.

#### Acceptance Criteria

1. THE Lens_Page SHALL show a crosshair using the Aim_Feature.
2. THE Lens_Page SHALL show a fire button placed by the Thumb_Feature.
3. WHEN the player presses the fire button, THE Lens_Page SHALL send a Shot to the Screen_Page with the phone id, the Crosshair_Point and the Clock_Time of the press.
4. WHEN the player presses the fire button outside the running phase, THE Lens_Page SHALL send no Shot and show the notice "Wait for GO!" during the countdown or "The round is not on" otherwise, for 1 second; and WHEN the Aim_Mode is Aim and the phone sees no screen, THE Lens_Page SHALL send no Shot and show "Point at the screen to aim" for 1.2 seconds.
5. THE Lens_Page SHALL draw the crosshair of a Phone on that Phone only.
6. WHEN a player types a name on the Phone, THE Lens_Page SHALL send that Player_Name to the Screen_Page.
7. THE Lens_Page SHALL keep camera frames on the Phone and send no camera frames over the network.
8. THE Ghost_Duel_App SHALL keep sound off until a player turns sound on.
9. THE Screen_Page SHALL choose the Aim_Mode of the Phones, through the two Aim_Mode buttons in the Top_Bar and through the **C** key.
10. WHERE the Aim_Mode is Aim, THE Lens_Page SHALL set the Crosshair_Point to the scene point under the centre of the phone's view.
11. WHERE the Aim_Mode is Arrows, THE Lens_Page SHALL glue the crosshair to the screen and move the Crosshair_Point with the pad.

### Requirement 12: Language

**User Story:** As a player, I want to read my phone's messages in my language, so that I understand the results.

#### Acceptance Criteria

1. THE Ghost_Duel_App SHALL use the Language_Feature so that each Phone picks the language it reads in.
2. THE Lens_Page SHALL show its own texts in the language that the Phone picked, in English or in Spanish.
3. IF a text has no translation in the picked language, THEN THE Lens_Page SHALL show the English text.
4. THE Screen_Page SHALL show its texts in English.

### Requirement 13: Screen as referee

**User Story:** As a spectator, I want the big screen to show what happens in the duel without showing the ghosts, so that the ghosts stay a secret of the phones.

#### Acceptance Criteria

1. THE Screen_Page SHALL draw a dark hall with candles.
2. THE Screen_Page SHALL draw no Ghost.
3. THE Screen_Page SHALL keep the Ghosts in its state, move them by the Clock and resolve the Shots.
4. THE Screen_Page SHALL draw the Top_Bar with the title, the two Aim_Mode buttons, the Time_Left in the middle, and each Phone's Player_Name and Score in the Phone_Colour.
5. WHILE the Urgent_Timer applies, THE Screen_Page SHALL draw the Time_Left in red.
6. WHEN the Game_Logic resolves a Shot, THE Screen_Page SHALL draw the Shot_Effect of that Shot in the shooter's Phone_Colour.
7. WHEN the Shot_Effect is a `miss`, THE Screen_Page SHALL draw a small ring at the aim point that grows and fades.
8. WHEN the Shot_Effect is a `hit`, THE Screen_Page SHALL draw a burst at the awarded Ghost's position with "+N <name>" rising above it, where N is the Ghost's points and `<name>` is the winner's Player_Name.
9. WHEN the Shot_Effect is a `hit` on a Golden_Ghost, THE Screen_Page SHALL flash the whole screen briefly.
10. WHEN a Shot is a Hit that loses the Resolution_Window to another Phone's Hit, THE Screen_Page SHALL draw a `miss` Shot_Effect for it.
11. WHILE the countdown is running, THE Screen_Page SHALL show 3, 2, 1, GO! and the line "The ghosts only show up on your phone".
12. WHILE no Phone has joined, THE Screen_Page SHALL show "Scan the code to join the duel".
13. IF a Phone has sent no Player_Name, THEN THE Screen_Page SHALL show `Player N` as the Player_Name, where N is the Phone's number.
14. THE Screen_Page SHALL keep the Scoreboard rows with Player_Name, Score, Hit_Count and Shot_Count and the Phone_Colour.

### Requirement 14: Results card

**User Story:** As a spectator, I want a clear results card at the end of a round, so that everybody knows who won.

#### Acceptance Criteria

1. WHEN the Results_Period starts, THE Game_Logic SHALL build the Results_Summary from the Scoreboard of the finished Round.
2. WHEN exactly one Phone is the Round_Winner, THE Game_Logic SHALL set the Results_Summary title to "<name> wins!", where `<name>` is that Phone's Player_Name.
3. WHEN two or more Phones are Round_Winner, including when every Score is 0, THE Game_Logic SHALL set the Results_Summary title to "A draw!".
4. IF the Round_Winner set is empty because there are no Phones, THEN THE Game_Logic SHALL set the Results_Summary title to "Round over".
5. THE Game_Logic SHALL give each Results_Summary row the Player_Name, the Hit_Count as Ghosts, the Accuracy and the Score.
6. WHEN the Shot_Count of a Phone is 0, THE Game_Logic SHALL report the Accuracy of that Phone as `–` (en dash), and WHEN the Shot_Count is above 0, THE Game_Logic SHALL report the Accuracy as a whole-number percentage.
7. WHILE the Results_Period is running, THE Screen_Page SHALL draw the Results_Card with the Results_Summary title, a table with the columns player, ghosts, accuracy and points, and the line "Next round in a few seconds · R to start now".

### Requirement 15: Phone display

**User Story:** As a player, I want to see the ghosts through my phone, glued to the screen, so that I can find them and shoot.

#### Acceptance Criteria

1. THE Lens_Page SHALL draw the Blue_Tint over the screen area, glued to the screen in perspective.
2. THE Lens_Page SHALL draw each Alive Ghost glued to the screen in perspective at the position computed by the Game_Logic for the current Clock_Time, over the Blue_Tint.
3. THE Lens_Page SHALL draw each Ghost with the Fade_Alpha computed by the Game_Logic for the current Clock_Time.
4. THE Lens_Page SHALL draw each Ghost facing the side given by its Facing.
5. THE Lens_Page SHALL draw a Golden_Ghost smaller than a Normal_Ghost, in gold, with a small crown.
6. WHILE the Crosshair_State is `over`, THE Lens_Page SHALL draw the crosshair in red.
7. WHEN the Lens_Page receives the award of a Ghost, THE Lens_Page SHALL show the Won_Ghost_Mark at the spot of that Ghost.
8. WHEN the Won_Ghost_Mark is for a Ghost that the Phone won, THE Lens_Page SHALL show `+N` with the Ghost's points, vibrate the Phone and play a sound.
9. WHEN the Won_Ghost_Mark is for a Ghost that another Phone won, THE Lens_Page SHALL show `stolen!` in the winner's Phone_Colour.
10. THE Lens_Page SHALL draw a chip at the top with the Phone_Colour, the Player_Name, the Score and the Time_Left.
11. WHEN the player presses the fire button, THE Lens_Page SHALL show a short white flash.
12. WHEN the Results_Period starts and at least one Phone is in the room, THE Lens_Page SHALL show a banner with the Banner_Outcome and the Scores.
13. WHEN the Banner_Outcome is computed, THE Game_Logic SHALL give `draw` to every Phone when two or more Phones are Round_Winner (including every Score at 0), `win` when the Phone is the only Round_Winner, and `lose` when the Round_Winner set has one Phone that is not this Phone.
14. THE chip SHALL show the Time_Left as "0:SS" while the Round is running, "starts in N" during the countdown (N the whole seconds left, rounded up), and no time otherwise.

### Requirement 16: Testability

**User Story:** As an app author, I want the game rules tested in Node, so that I can trust them without a phone.

#### Acceptance Criteria

1. THE Game_Logic SHALL provide each of the pure functions for Ghost position, Ghost creation, respawn, hit test, Hit resolution, scoring, Fade_Alpha, Facing, Round phase, Results_Summary, Accuracy, Crosshair_State, Won_Ghost_Mark, Banner_Outcome, Urgent_Timer and Shot_Effect as a named export.
2. THE Ghost_Duel_App SHALL include `apps/ghost-duel/app.test.js` that uses the `node:test` runner and runs with `npm test`.
3. THE Ghost_Duel_App tests SHALL run with no sound and no output beyond the test report.
4. THE Ghost_Duel_App tests SHALL check the correctness properties listed in this document for the Game_Logic.
5. THE Ghost_Duel_App tests SHALL check the app through the library API, the room's messages and what a person does on the page.

### Requirement 17: Exact look of the Screen_Page

**User Story:** As a spectator, I want the hall and the scoreboard to look the same every time, so that the game is easy to read from across the room.

#### Acceptance Criteria

1. THE Screen_Page SHALL paint the hall once per screen scale: a vertical wall gradient #1a1228 at 0, #2a1c36 at 0.7 and #1a1020 at 1; vertical stripes 18 units wide every 40 units from y 0 to 640 in rgba(255,255,255,.025).
2. THE hall SHALL have three arched windows centred at x 300, 800 and 1300, 220 units wide, from y 150 to y 540 with a round top: sky gradient #22305a to #4a3e6a, 14 stars of 2 by 2 units in rgba(255,255,255,.7), a dark ground silhouette #120c1a along the bottom, a frame #0c0812 14 units wide, and a vertical bar and a cross bar at y 360, 6 units wide. The middle window has the moon at (830, 270): a halo of radius 80 in rgba(255,246,220,.15) and a disc of radius 46 in #fff4d6. Under each window, moonlight on the floor: a shape from the window's width at y 660 to 60 units wider on each side at y 900, with a gradient from rgba(160,180,255,.10) to transparent.
3. THE hall SHALL have two portraits at x 550 and 1050: a frame #7a5a26 of 108 by 140 units from y 250, a dark canvas #1e1824 of 84 by 116 units, and a figure in #3c3046 (a head ellipse of radii 18 and 22 at y 310 and shoulders, the top half of an ellipse of radii 32 and 26 at y 372).
4. THE hall SHALL have a wainscot #2a1a14 from y 640 to 660, a floor #3a2418 from y 660 to 900 with board lines in rgba(0,0,0,.35), 2 units wide, every 34 units from y 690 and joints every 180 units, shifted by 90 on every other row, and a rug: an ellipse #5a1e2a at (800, 800) with radii 420 and 70 and a border ellipse #a07a3a, 4 units wide, with radii 390 and 58.
5. THE hall SHALL have three candelabras at x 300, 800 and 1300 in #6a5428 (a stem of 12 by 70 from y 540, a base of 60 by 10 at y 600, an arm of 64 by 6 at y 540), each with three candles #efe4c8 of 8 by 30 from y 512 at x − 26, x and x + 26, and a chandelier: a cord #0c0812, 3 units wide, from y 96 to 130 and an ellipse #4a3a1e at (800, 136) with radii 70 and 10.
6. THE Screen_Page SHALL draw a live flame on each candle every frame: a glow, a radial gradient from rgba(255,200,120,.32) to transparent with radius 60 centred at (candle x, 502), and a flame, an ellipse #ffcf6a of radii 4.5 and f / 2 centred at (candle x, 508 − f / 2), with f = 12 + 6 · |sin(t / 140 + 1.7 · i + x)|, where t is the time in ms, i is −1, 0 or 1 for the candle and x the candelabra's x.
7. WHEN a Golden_Ghost is awarded, THE Screen_Page SHALL fill the scene with rgba(200,220,255, 0.35 · (1 − u)) for 500 ms, u going from 0 to 1.
8. THE Screen_Page SHALL draw each Shot_Effect for 1.8 seconds with additive ("lighter") compositing, u being its age in seconds. A hit: 22 dots at the angles 0.2856 · k + 2u, at the distance 18 + 150 · smoothstep(min(1, u)) (the vertical distance times 0.75), of radius 10 · (1 − u / 1.8) and alpha 0.7 · (1 − u / 1.5); a ring of radius 30 + 120u, 6 units wide, alpha 0.9 − u; and the label "+N <name>" in Georgia bold 40, alpha 1 − u / 1.8, centred 70 + 50u above the spot. A miss: a ring of radius 12 + 46u, 5 units wide, alpha 0.9 − 1.2u, and a dot of radius 7, alpha 0.8 − 1.5u. All in the shooter's Phone_Colour.
9. THE Top_Bar SHALL be a rectangle at (24, 20), 1552 by 74 units, radius 14, in rgba(6,4,14,.78), with the title "Ghost Duel" in Georgia bold 34, #efe6d2, at (50, 69).
10. THE two Aim_Mode buttons SHALL read "🎯 Aim with the phone" and "✛ Arrows" in Inter bold 18, start at x 256, sit at y 34, be 46 units tall with radius 23, as wide as their text plus 32 and 10 units apart, outlined 2 units wide in rgba(239,230,210,.5); the chosen one filled #efe6d2 with text #14101e, the other filled rgba(239,230,210,.08) with text #cfc6b4. After them the hint "C" in Inter 600 14, #8f86a6.
11. THE Top_Bar SHALL draw the players from the right edge at x 1550 leftwards, from the lowest Score to the highest: each the Score in Georgia bold 34 with baseline 70 and the Player_Name in Inter 600 18 with baseline 66, 10 units to the left of the Score, both in the Phone_Colour, the next player 36 units further left.
12. WHILE the Round is running, THE Top_Bar SHALL show the Time_Left as "0:SS" centred at (800, 70) in Georgia bold 34, #efe6d2, or #ff6a6a while the Urgent_Timer applies. WHILE no Phone is in the room, it SHALL show "Scan the code to join the duel" centred at (800, 66) in Inter 600 22, #efe6d2.
13. WHILE the countdown runs, THE Screen_Page SHALL draw "3", "2", "1" or "GO!" centred at (800, 520) in Georgia bold of size 180 + 80u in rgba(239,230,210, 1 − 0.6u), u being the part of the current second that has passed, and the line "The ghosts only show up on your phone" centred at (800, 610) in Inter 600 26, #c9bfe0.
14. THE Results_Card SHALL be 740 units wide from x 430 and 170 + 62 · rows tall, centred on y 450, radius 22, in rgba(6,4,14,.88) with a 2-unit outline in rgba(239,230,210,.2). The title in Georgia bold 46, centred at top + 66, in the single winner's Phone_Colour or #efe6d2. The headers PLAYER (left at 480), GHOSTS (right at 850), ACCURACY (right at 990) and POINTS (right at 1120) in Inter 600 16, #8f86a6, at top + 112. One row per player, highest Score first, baseline top + 158 + 62 · i: a dot of radius 11 in the Phone_Colour at (492, y − 9), the Player_Name in Georgia bold 28 in the Phone_Colour from x 514, Ghosts and Accuracy in Inter 600 24, #efe6d2, right at 850 and 990, the Score in Georgia bold 30 in the Phone_Colour right at 1120. The line "Next round in a few seconds · R to start now" centred at top + h − 22 in Inter 600 16, #8f86a6.

### Requirement 18: Exact look of the Lens_Page

**User Story:** As a player, I want the ghosts, the marks and the chip to look the same on every phone, so that the duel feels like one game.

#### Acceptance Criteria

1. THE Lens_Page SHALL draw the Blue_Tint as rgba(20,40,70,.25) over the screen area.
2. THE Lens_Page SHALL draw each Ghost in scene units around its position, scaled by its Size_Factor, with alpha Fade_Alpha: a body from (−34, −18) with a round top (a curve through (−34, −62) and (34, −62) to (34, −18)), down to (36 + 3 · sin(w), 34), then four scallops back to the left (scallop i ends at x 36 − 18 · (i + 1), y 34 + 7 · sin(w + 1.7i), its control point 9 units right and 18 units lower), with w = t / 200 + the Ghost id; filled with a radial gradient from (−8, −30) radius 4 to (0, −5) radius 70, from rgba(255,255,255,.97) to rgba(235,245,255,.88) at 0.55 (rgba(255,240,190,.9) for a Golden_Ghost) to the Ghost colour; a glow of blur 28 in the Ghost colour; an outline 2.5 units wide in the Ghost colour; two eyes and a mouth, dark ellipses (#111) of radii 6 and 8 at (−12 + o, −26), (12 + o, −26) and (o, −6), o being 6 toward the Facing side. The Ghost colour is #9fd8ff, or #ffd24a for a Golden_Ghost, which also wears a crown #ffd24a through (−16, −58), (−10, −72), (0, −62), (10, −72) and (16, −58).
3. THE Won_Ghost_Mark SHALL be drawn in the winner's Phone_Colour (for both "+N" and "stolen!") in Georgia bold 46 with a black shadow of blur 8, 50 units above the spot, rising 60 units and fading out over 1.1 seconds.
4. THE crosshair SHALL be drawn in the Phone's own Phone_Colour, and in #ff5a5a while the Crosshair_State is over. In Arrows mode it is a circle of radius 34 with four ticks from 22 to 50 units out, drawn 9 units wide in rgba(0,0,0,.6) and then 4 units wide in its colour.
5. THE shot flash SHALL fill the view with rgba(255,255,255, 0.28 · (1 − u)) for 160 ms.
6. THE chip SHALL sit centred across the view with its top 92 px below the top of the view (plus the safe area), as a pill with padding 8 px by 18 px, radius 22 px, background rgba(0,0,0,.6), text Inter bold 17 in #eee, items 10 px apart: a dot of 12 px in the Phone_Colour (#666 before the screen lists the Phone), the Player_Name (or "Joining…" before the screen lists the Phone), the Score as "N pts" in Georgia bold 22, and the time of Requirement 15.14.
7. THE banner SHALL be centred at 40 percent of the view height in Georgia bold 32, white, with a black shadow: "You win!", "You lose" or "A draw!", and under it, in Inter 600 17, every player as "<name> <score>" from the highest Score, joined by " · ", followed by " · results on the screen". WHILE no Round has started, the banner SHALL read "Waiting for the round…".
8. THE Lens_Page SHALL show the notice "GO! Shoot the ghosts" for 1.2 seconds when the Round starts running, and on an Aim_Mode change "Arrows: hold the phone still, steer with ▲▼◀▶" or "Aim: move the phone to aim" for 2.2 seconds.
9. THE fire button SHALL read "SHOOT" in the colour #ff5a5a.
10. WHEN the Phone wins a Ghost, THE Lens_Page SHALL vibrate [30, 30, 60] ms and play a 900 Hz tone for 500 ms; WHEN the player shoots, it SHALL play a 1400 Hz tone for 180 ms (the library's `audio.beep`). Both stay silent while sound is off.

## Correctness Properties

These properties apply to the Game_Logic. Each one holds for all valid inputs and is checked with many generated cases, using a fixed Spawn_Seed so that failures repeat.

1. **Position at a given age and clock time (Requirements 2.1 to 2.3)**
   - For every Ghost and Age `a`, the position equals `x = cx + ax*sin(a*wx + px)` and `y = cy + ay*sin(a*wy + py) + 7*sin(3.1*a + px)`.
   - The position at Clock_Time `t` equals the position at Age `(t - spawn) / 1000`.
   - Two calls with the same Ghost and Clock_Time return the same point, so every Phone agrees.

2. **Sway stays inside the Hall (Requirements 2.4, 2.5)**
   - For every created Ghost, ax is from 80 to 280 and ay is from 40 to 150.
   - For every created Ghost and every Age in its lifetime, the position lies inside x from 200 to 1400 and y from 190 to 720.
   - The bound holds at the extremes of the sway, including the 7-unit wobble in y.

3. **Speed ranges per kind (Requirements 2.6, 2.7)**
   - For every Normal_Ghost, 0.5 <= wx <= 1.2 and 0.6 <= wy <= 1.4.
   - For every Golden_Ghost, 1.5 <= wx <= 2.2 and 1.8 <= wy <= 2.6.
   - The lowest golden wx and wy are greater than the highest normal wx and wy.

4. **Lifetime per kind (Requirements 3.1 to 3.4)**
   - For every created Normal_Ghost, 7000 <= lifetime <= 11000.
   - For every created Golden_Ghost, 5000 <= lifetime <= 7000.
   - A Ghost is Alive exactly when `spawn <= t < spawn + lifetime` and it is not awarded.

5. **Respawn and always four ghosts (Requirements 4.1 to 4.5)**
   - After any sequence of expiries and awards during a Round, while more than 2500 ms are left, the count of Alive plus scheduled Ghosts is 4.
   - No Ghost is created while 2500 ms or less of the Round are left.
   - Each replacement has a spawn Clock_Time from 0 ms to 1200 ms after the event that caused it.
   - The same Spawn_Seed produces the same Ghost sequence.

6. **Golden share and points (Requirements 5.1, 5.2, 5.6)**
   - Over a large sample, the Golden_Ghost share falls from 18% to 26%.
   - Points are 3 for a Golden_Ghost and 1 for a Normal_Ghost.

7. **Size factor and hit radius (Requirements 5.3 to 5.5)**
   - For every Normal_Ghost, 0.85 <= Size_Factor <= 1.15.
   - For every Golden_Ghost, Size_Factor = 0.62.
   - For every Ghost, Hit_Radius = 64 × Size_Factor.
   - A Golden_Ghost's Hit_Radius is smaller than the smallest Normal_Ghost's Hit_Radius.

8. **Fade in and out (Requirement 15.3)**
   - Fade_Alpha is 0 at Age 0 and at the end of the lifetime.
   - Fade_Alpha rises linearly from 0 to 1 over the first 0.6 s and falls linearly from 1 to 0 over the last 0.6 s.
   - Fade_Alpha is 1 for every Age between 0.6 s and the lifetime minus 0.6 s.
   - Fade_Alpha is always from 0 to 1.

9. **Facing direction (Requirement 15.4)**
   - Facing is `right` when the horizontal velocity `ax*wx*cos(a*wx + px)` is positive and `left` when it is negative.
   - Facing is a pure function of the Ghost and the Clock_Time.

10. **Hit test with per-ghost radius (Requirements 6.1 to 6.5)**
    - A point at a distance <= Hit_Radius of that Ghost from its position at the Shot's Clock_Time is a Hit.
    - A point at a distance > Hit_Radius of that Ghost is a miss.
    - A Shot outside the Alive interval is a miss.
    - A Shot with non-finite fields is a miss.
    - A point that is a Hit for a Normal_Ghost of Size_Factor 1.0 at a given distance can be a miss for a Golden_Ghost at the same distance.

11. **First hit wins (Requirements 7.1 to 7.8)**
    - For any set of Hits on one Ghost inside a Resolution_Window, the winner is the Hit with the smallest Clock_Time, and the lower phone id on equal Clock_Time.
    - The result does not change when the same Hits arrive in any order.
    - A Ghost is awarded at most once, whatever the number of Hits.
    - Hits that arrive after the window closes, or after the award, change nothing.

12. **Scoring and counters (Requirements 8.1 to 8.8, 9.1, 9.5, 9.10)**
    - Each Phone's Score equals the sum of the points of the Ghosts awarded to that Phone.
    - The sum of all Scores equals the sum of the points of all awarded Ghosts.
    - An award changes the Score of the winning Phone only.
    - For every Phone, Hit_Count <= Shot_Count.
    - A new Round sets every Score, Hit_Count and Shot_Count to 0.
    - A Shot during the countdown or the Results_Period changes no Score, Hit_Count or Shot_Count.

13. **Scoreboard content and names (Requirements 10.3, 10.4, 13.13, 13.14)**
    - Each Scoreboard row holds the Player_Name, the Score, the Hit_Count and the Shot_Count of its Phone, and the row's colour is the Phone_Colour.
    - A Phone with no typed name shows `Player N`, where N is the Phone's number.
    - A Phone that leaves has no row; a Phone that joins again has a Score, Hit_Count and Shot_Count of 0 and the lowest free Phone number.

14. **Round phase and winner (Requirements 9.3, 9.6 to 9.10, 9.12, 10.1)**
    - With no Round start the phase is `waiting`. For Clock_Time `t` and Round start `s`, the phase is `countdown` when `0 <= t - s < 3000`, `running` for the next `ROUND_SECONDS × 1000` ms, and `results` after that.
    - After 12000 ms of `results` the next Round starts only when at least one Phone is in the room.
    - The Round_Winner set is exactly the set of Phones with the highest Score, including every Phone when all Scores are tied at 0, and is empty only when there are no Phones.
    - A Phone that joins mid-round has a Score of 0 and is able to shoot.

15. **Results summary title (Requirements 14.1 to 14.4)**
    - When exactly one Phone has the highest Score, the title is "<name> wins!" with that Phone's Player_Name.
    - When two or more Phones share the highest Score, including every Phone at 0, the title is "A draw!".
    - When there are no Phones, the title is "Round over", and this is the only case with that title.
    - The title is a pure function of the Scoreboard and does not depend on the order of its rows.

16. **Results summary rows and accuracy (Requirements 14.5, 14.6)**
    - The Results_Summary has one row per Scoreboard row, and each row holds the same Player_Name and Score, and Ghosts equal to the Hit_Count.
    - For a Phone with Shot_Count above 0, the Accuracy equals the Hit_Count divided by the Shot_Count times 100, rounded to the nearest whole number, shown with a `%` sign.
    - For a Phone with Shot_Count 0, the Accuracy is `–` (en dash), with no `%` sign.
    - Because Hit_Count <= Shot_Count, a Phone with Shot_Count above 0 has an Accuracy from 0% to 100%.

17. **Crosshair over a ghost (Requirements 15.6, 6.1 to 6.3)**
    - The Crosshair_State is `over` exactly when the Crosshair_Point lies at a distance <= Hit_Radius from at least one Alive Ghost's position at the current Clock_Time.
    - The Crosshair_State is `off` when there is no Alive Ghost.
    - A Crosshair_Point between the Hit_Radius of a Golden_Ghost and the Hit_Radius of a Normal_Ghost of the same position gives `over` for the Normal_Ghost and `off` for the Golden_Ghost.
    - A Ghost that expired or was awarded does not make the state `over`.

18. **Won ghost mark for a phone (Requirements 15.7 to 15.9, 10.7)**
    - For an award whose winning phone id equals the Phone's id, the Won_Ghost_Mark is `+N`, where N is the Ghost's points (3 for golden, 1 for normal).
    - For an award whose winning phone id differs from the Phone's id, the Won_Ghost_Mark is `stolen!` with the winner's Phone_Colour.
    - For one award, exactly one Phone gets `+N` and every other Phone gets `stolen!`.

19. **Banner outcome (Requirements 15.12, 15.13)**
    - The Banner_Outcome is `win` exactly when the Phone is the only Round_Winner.
    - The Banner_Outcome is `draw` for every Phone when there are two or more Round_Winner, including when every Score is 0.
    - The Banner_Outcome is `lose` when the Round_Winner set has exactly one Phone and it is not this Phone.
    - With no Phones there is no banner to show.
    - Across the Phones of one Round, at most one Phone gets `win`, and a Round with a `win` has no `draw`.

20. **Urgent timer (Requirements 13.5)**
    - The Urgent_Timer applies exactly when the phase is `running` and the time left in the Round is greater than 0 ms and at most 10000 ms.
    - The Urgent_Timer does not apply during the countdown, during the results, or while more than 10000 ms are left.
    - The Time_Left is the time left in the Round in whole seconds, rounded up, and is from 0 to `ROUND_SECONDS`.

21. **Shot effect model (Requirements 13.6 to 13.10)**
    - A resolved Shot that is not awarded gives a `miss` Shot_Effect at the Shot's aim point, in the shooter's Phone_Colour.
    - A Shot that is awarded gives a `hit` Shot_Effect at the Ghost's position at the award, in the shooter's Phone_Colour, with the label "+N <name>", where N is the Ghost's points.
    - A Hit that loses the Resolution_Window gives a `miss` Shot_Effect.
    - The full-screen flash is set exactly when the Shot_Effect is a `hit` on a Golden_Ghost.
    - Every Shot_Effect has an age-based progress from 0 to 1 and none is drawn after progress 1.
