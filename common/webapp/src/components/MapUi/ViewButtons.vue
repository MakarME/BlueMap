<template>
  <div class="view-buttons" role="group" :aria-label="$t('controls.title')">
    <button v-for="view in views" :key="view" :aria-pressed="state === view" @click="select(view)">
      {{ $t('mapUi.' + view) }}
    </button>
  </div>
</template>

<script>
export default {
  name: "ViewButtons",
  computed: {
    views() {
      const available = this.$bluemap.mapViewer.data.map?.views;
      return ["flat", "iso", "perspective", "free"].filter(view => available?.includes(view));
    },
    state() {
      return this.$bluemap.appState.controls.state;
    }
  },
  methods: {
    select(view) {
      const app = this.$bluemap;
      const ms = app.viewTransition();
      const minDistance = this.state === "free" ? 100 : 0;
      switch (view) {
        case "flat": return app.setFlatView(ms, minDistance);
        case "iso": return app.setIsoView(ms, minDistance);
        case "perspective": return app.setPerspectiveView(ms, minDistance);
        case "free": return app.setFreeFlight(ms);
      }
    }
  }
}
</script>

<style lang="scss">
.view-buttons {
  display: flex;
  font-size: 14px;

  button {
    flex: auto;
    padding: 0 12px;
    height: 44px;

    &[aria-pressed="true"] {
      background: var(--ff-active);
      color: var(--ff-active-text);
    }
  }
}

.side-menu .view-buttons {
  flex-direction: column;
}
</style>
