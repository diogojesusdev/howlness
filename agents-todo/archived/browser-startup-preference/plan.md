# Browser startup preference

## Goal

Label the browser button and let users choose whether howlness opens in the desktop window or a local browser.

## Steps

1. Persist the preferred interface and use it at launch.
2. Switch immediately between interfaces while keeping the engine and sessions alive.
3. Leave a message in a browser tab when switching to desktop, since the browser may refuse to close it.
4. Verify both transitions, restarting, error handling, and local access boundaries.

## Done

The labeled button and preference work in the desktop and browser interfaces, including on the next launch.
