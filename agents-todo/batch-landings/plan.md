# Faster parallel landings

## Goal

Reduce queue waits for concurrent work without landing unverified changes or losing other sessions' work.

## Steps

1. Measure the landing queue and identify the slowest repeated work.
2. Prototype batching compatible queued branches and checking their combined tree once.
3. Test success, conflicts, failed checks, concurrent changes and recovery in isolated repositories.
4. Compare throughput with the existing worker. Land only if the result is safe and improves throughput.

## Done

The tested workflow reduces repeated work while preserving clean-tree checks, conflict isolation and atomic landing.
