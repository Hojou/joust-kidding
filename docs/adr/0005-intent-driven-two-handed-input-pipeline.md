# 5. Intent-Driven Two-Handed Input Pipeline and Directional Combat

We decided to structure player input as a "Direction-First" pipeline where selecting a direction (WASD / D-Pad) immediately turns the combatant and defaults to movement, with action buttons (J/K/L, U/I/O, or Gamepad face buttons) modifying the intent to Fast Attack, Heavy Attack, or Directional Block. Attacks and Blocks are directional by default—protecting or hitting only in front—and selections remain modifiable until the fixed 3.0-second Planning Phase clock expires or a Cancel button is pressed.

## Consequences

- Solves tactile ergonomics for both gamepads and keyboards by supporting a two-handed layout (Left Hand = WASD / D-Pad, Right Hand = J/K/L or U/I/O, Gamepad = D-Pad + Face buttons).
- Eliminates the need to click tiny on-screen action buttons during fast-paced play while preserving mouse-click fallback.
- Introduces positional vulnerability (flanking and backstabs bypass standard Directional Guard).
