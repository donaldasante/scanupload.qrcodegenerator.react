<script setup lang="ts">
withDefaults(
    defineProps<{
        isConnected?: boolean;
    }>(),
    {
        isConnected: false
    }
);
</script>

<template>
    <!-- ScanUpload mark; the ring around it shows the connection status. -->
    <span :class="isConnected ? 'sqg-logo sqg-logo--connected' : 'sqg-logo sqg-logo--disconnected'">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="6 6 52 52" aria-hidden="true" focusable="false">
            <path d="M37 14H23a9 9 0 0 0 0 18h18a9 9 0 0 1 0 18H27" fill="none" stroke="#fff" stroke-width="9" />
            <rect x="43" y="7.5" width="13" height="13" rx="3" fill="#bfdbfe" />
            <rect x="8" y="43.5" width="13" height="13" rx="3" fill="#bfdbfe" />
        </svg>
    </span>
</template>
