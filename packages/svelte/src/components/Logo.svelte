<script lang="ts">
    import { LOGO_MARK_SVG } from '../icons';

    interface Props {
        isConnected?: boolean;
    }

    let { isConnected = false }: Props = $props();
</script>

<span class={isConnected ? 'sqg-logo sqg-logo--connected' : 'sqg-logo sqg-logo--disconnected'}>
    {@html LOGO_MARK_SVG}
</span>
