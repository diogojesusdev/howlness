<script lang="ts">
import type { Scope } from '@howlness/protocol';
import type { RailGroup } from '../railGroups';
import OrchestratorButton from './OrchestratorButton.svelte';

/** The rail's lead row of a change group (see rail.svelte.ts): the change's orchestrator. */
let { scope, group }: { scope: Scope; group: RailGroup } = $props();
</script>

<OrchestratorButton scopeId={scope.id} change={group.key} rail disabled={group.hint === 'not active'} />
