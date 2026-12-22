<script lang="ts">
import type { BackendId, ModelInfo } from '@howlness/protocol';
import StagesConfiguration from './StagesConfiguration.svelte';

let { backend, models }: { backend: BackendId; models: ModelInfo[] } = $props();
</script>

<StagesConfiguration {backend} {models} />
