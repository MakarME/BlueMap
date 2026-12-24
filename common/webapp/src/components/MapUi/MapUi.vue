<template>
  <div class="map-ui" :class="{flight: state === 'free'}">
    <div class="map-toolbar">
      <ViewButtons v-if="viewer.map?.views.length" />
      <div class="map-actions">
        <button v-if="state === 'iso' || state === 'perspective'" @click="$bluemap.rotateView()">
          {{ $t('mapUi.rotate') }}
        </button>
        <template v-if="viewer.map && state !== 'free'">
          <button class="icon" :title="$t('mapUi.zoomOut')" :aria-label="$t('mapUi.zoomOut')" @click="zoom(3)">−</button>
          <button class="icon" :title="$t('mapUi.zoomIn')" :aria-label="$t('mapUi.zoomIn')" @click="zoom(-3)">+</button>
        </template>
        <MenuButton :title="$t('menu.tooltip')" :aria-label="$t('menu.tooltip')" @action="$bluemap.appState.menu.reOpenPage()" />
      </div>
    </div>
    <div v-if="viewer.map" class="map-footer">
      <MarkerPanel />
      <div class="coordinates">x {{ Math.round(position.x) }}  z {{ Math.round(position.z) }}</div>
    </div>
  </div>
</template>

<script>
import MenuButton from "../ControlBar/MenuButton.vue";
import MarkerPanel from "./MarkerPanel.vue";
import ViewButtons from "./ViewButtons.vue";

export default {
  name: "MapUi",
  components: {MenuButton, MarkerPanel, ViewButtons},
  computed: {
    viewer() {
      return this.$bluemap.mapViewer.data;
    },
    position() {
      return this.viewer.controlsManager.position;
    },
    state() {
      return this.$bluemap.appState.controls.state;
    }
  },
  methods: {
    zoom(delta) {
      const mouseZoom = this.$bluemap.mapViewer.controlsManager.controls?.mouseZoom;
      if (mouseZoom) mouseZoom.deltaZoom += delta;
    }
  }
}
</script>

<style lang="scss">
.map-ui {
  position: absolute;
  inset: calc(12px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right))
         calc(12px + env(safe-area-inset-bottom)) calc(12px + env(safe-area-inset-left));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  font-size: 15px;
  line-height: 1.35;
  color: var(--theme-fg);

  .map-toolbar, .map-footer {
    display: flex;
    gap: 10px;
  }

  .map-toolbar {
    flex-wrap: wrap;
  }

  .map-footer {
    align-items: flex-end;
    min-height: 0;
  }

  .map-actions, .view-buttons, .marker-panel, .coordinates {
    background: var(--ff-panel);
    border: 1px solid var(--theme-bg-light);
    border-radius: 9px;
    box-shadow: var(--ff-shadow);
  }

  .map-actions, .view-buttons {
    overflow: hidden;
  }

  .map-actions, .view-buttons, .marker-panel {
    pointer-events: auto;
  }

  .map-actions, .coordinates {
    margin-left: auto;
  }

  .map-actions {
    display: flex;
    height: 44px;

    button {
      padding: 0 12px;
    }

    .icon, .menu-button {
      width: 44px;
      padding: 0;
    }

    .icon {
      font-size: 24px;
    }
  }

  .coordinates {
    padding: 7px 12px;
    font-variant-numeric: tabular-nums;
    white-space: pre;
    flex: none;
  }

  @media (max-width: 640px) {
    .map-toolbar {
      flex-direction: column;
      align-items: flex-start;
    }

    .view-buttons {
      width: 100%;
      box-sizing: border-box;

      button {
        padding: 0 4px;
      }
    }

    .map-footer {
      flex-direction: column-reverse;
    }

    .marker-panel {
      align-self: flex-start;
    }

    &.flight .marker-panel {
      display: none;
    }
  }
}

#ff-mobile-controls:not(.disabled) + .map-ui .map-footer {
  margin-bottom: min(30vmax, 48vh);
}
</style>
