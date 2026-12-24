# BaseFriend Arena — Game Menu & Coin Flip Fix

- Coin Flip result display no longer references a missing `cf-share` element.
- Coin Flip uses a local free-play result and always animates without waiting for cloud sync.
- A fallback animation is used if the browser does not support the Web Animations API.
- Games are shown in a permanent vertical Game Library section, not a dropdown.
- The selected game opens below the library.
- Player registration is requested only when a player selects a game; it is no longer forced on page load.
- Existing theme, game rules, profile fields, reward display, and leaderboard sections are preserved.

No wallet, payment, deposit, withdrawal, or token-transfer flow is enabled.
