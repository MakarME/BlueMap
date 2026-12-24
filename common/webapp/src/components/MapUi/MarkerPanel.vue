<template>
  <div class="marker-panel">
    <button class="heading" :aria-expanded="expanded" @click="expanded = !expanded">
      <span>{{ expanded ? title : $t('mapUi.territories') }}</span>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 11L8 5L14 11" fill="none" stroke="currentColor" stroke-width="2"/>
      </svg>
    </button>
    <template v-if="expanded">
      <div v-if="marker?.detail && marker.detail !== title" class="detail">{{ marker.detail }}</div>
      <button v-for="set in layers" :key="set.id" role="switch" :aria-checked="set.visible" @click="toggle(set)">
        <span>{{ set.id === 'bm-players' ? $t('players.title') : set.label || set.id }}</span>
        <SwitchHandle :on="set.visible" />
      </button>
    </template>
  </div>
</template>

<script>
import SwitchHandle from "../Menu/SwitchHandle.vue";

function containsMarker(sets, marker) {
  return sets.some(set => set.markers.includes(marker) || containsMarker(set.markerSets, marker));
}

export default {
  name: "MarkerPanel",
  components: {SwitchHandle},
  data() {
    return {
      expanded: !window.matchMedia("(max-width: 575.98px)").matches
    }
  },
  computed: {
    sets() {
      return this.$bluemap.mapViewer.markers.data.markerSets;
    },
    layers() {
      return this.sets.filter(set => set.toggleable && set.id !== "bm-popup-set")
        .sort((a, b) => (a.sorting || 0) - (b.sorting || 0));
    },
    marker() {
      const selected = this.$bluemap.appState.selectedMarker;
      return selected && containsMarker(this.sets, selected) ? selected : null;
    },
    title() {
      return this.marker ? this.marker.label || this.marker.id : this.$t("mapUi.hint");
    }
  },
  methods: {
    toggle(set) {
      set.visible = !set.visible;
      set.saveState();
    }
  },
  watch: {
    marker: {
      immediate: true,
      handler(marker) {
        if (marker) {
          this.expanded = true;
          this.$nextTick(() => {
            this.$el.scrollTop = 0;
          });
        }
      }
    }
  }
}
</script>

<style lang="scss">
.map-ui .marker-panel {
  width: min(310px, 100%);
  box-sizing: border-box;
  max-height: 45vh;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;

  button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    text-align: left;
    width: 100%;
    min-height: 40px;
    padding: 8px 14px;

    &[role="switch"] {
      border-top: 1px solid var(--theme-bg-light);
    }

    svg, .switch {
      flex: none;
    }
  }

  .heading {
    font: 700 20px/1.2 var(--ff-heading);

    &[aria-expanded="true"] svg {
      transform: rotate(180deg);
    }
  }

  .detail {
    padding: 0 14px 12px;
    white-space: pre-line;
    color: var(--theme-fg-light);
  }
}
</style>
