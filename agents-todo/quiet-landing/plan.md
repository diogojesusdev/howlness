# Quiet landing

## Goal

Run landing and its verification without opening terminal or mock application windows on the user's desktop.

## Steps

1. Trace the landing worker and verification process launches.
2. Make background launches non-disruptive while keeping failures and logs visible.
3. Add focused regression checks and update the landing documentation.

## Done

Landing checks run without visible windows, and failures remain discoverable through landing status and logs.
