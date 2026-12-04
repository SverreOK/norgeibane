// High-definition Cesium viewer setup: HiDPI resolution, 4× MSAA + FXAA, HDR,
// sharp tile loading, multi-source HD imagery (Esri World Imagery / EOX
// Sentinel-2 cloudless / Cesium Ion) + NASA Black Marble night lights across
// the true real-time solar terminator.

/* global Cesium */

import { config } from '../config-loader.js';

export async function createViewer(containerId) {
  const hasToken = Boolean(config.ionToken);
  if (hasToken) {
    Cesium.Ion.defaultAccessToken = config.ionToken;
  }

  const viewer = new Cesium.Viewer(containerId, {
    baseLayer: false, // imagery added explicitly below
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    infoBox: false, // we render our own panel
    selectionIndicator: false,
    requestRenderMode: false, // satellites & trails update every frame
    useBrowserRecommendedResolution: false, // enable native HiDPI / Retina rendering
    msaaSamples: 4, // hardware anti-aliasing for razor-sharp orbit trails & limb
    contextOptions: {
      webgl: {
        antialias: true,
        powerPreference: 'high-performance',
      },
    },
  });

  // Crisp HiDPI rendering (capped at 2x to keep 60fps smooth on 4K/5K displays).
  const syncDpr = () => {
    viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2);
  };
  syncDpr();
  window.addEventListener('resize', syncDpr);

  // Anti-aliasing & HDR lighting for luminous atmosphere, city lights & trails.
  if (viewer.scene.context?.webgl2) {
    viewer.scene.msaaSamples = 4;
  }
  viewer.scene.postProcessStages.fxaa.enabled = true;
  viewer.scene.highDynamicRange = true;
  viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#03060c');

  // Real-time clock with time-travel support: advances with real seconds ×
  // multiplier (1 = live). The "now" button in the HUD re-syncs to UTC.
  viewer.clock.clockStep = Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER;
  viewer.clock.multiplier = 1;
  viewer.clock.shouldAnimate = true;

  const globe = viewer.scene.globe;
  globe.enableLighting = true;
  globe.dynamicAtmosphereLighting = true;
  globe.dynamicAtmosphereLightingFromSun = true;
  globe.showGroundAtmosphere = true;
  globe.maximumScreenSpaceError = 1.25; // force sharper, higher-detail tiles
  globe.tileCacheSize = 250;
  globe.preloadAncestors = true;
  globe.preloadSiblings = true;
  globe.atmosphereLightIntensity = 14.0;
  globe.atmosphereRayleighScaleHeight = 10000;
  globe.baseColor = Cesium.Color.fromCssColorString('#040a16');

  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.show = true;
    viewer.scene.skyAtmosphere.saturationShift = 0.14;
    viewer.scene.skyAtmosphere.brightnessShift = 0.04;
  }
  if (viewer.scene.sun) {
    viewer.scene.sun.show = true;
    viewer.scene.sun.glowFactor = 1.4;
  }
  if (viewer.scene.moon) {
    viewer.scene.moon.show = true;
  }

  // Camera zoom limits tuned for both close ground-station views and 44,000 km HEO apogee.
  const ctrl = viewer.scene.screenSpaceCameraController;
  ctrl.minimumZoomDistance = 80000;
  ctrl.maximumZoomDistance = 1.45e8;

  const layers = viewer.imageryLayers;
  let hdLayer = null;
  let sentinelLayer = null;
  let nightLayer = null;
  let bordersLayer = null;

  if (hasToken) {
    // Day: Bing Maps Aerial via Ion. Terrain: Cesium World Terrain.
    hdLayer = layers.addImageryProvider(
      await Cesium.createWorldImageryAsync({
        style: Cesium.IonWorldImageryStyle.AERIAL,
      }),
    );
    tuneDayLayer(hdLayer);
    viewer.scene.setTerrain(
      new Cesium.Terrain(Cesium.createWorldTerrainAsync()),
    );
    // Night: NASA Black Marble hosted on Ion (asset 3812).
    nightLayer = layers.addImageryProvider(
      await Cesium.IonImageryProvider.fromAssetId(3812),
    );
    tuneNightLayer(nightLayer);
  } else {
    // Primary HD Day: Esri World Imagery (sub-meter aerial/satellite + ocean
    // bathymetry shading, free CORS-enabled tiles, no key required).
    hdLayer = layers.addImageryProvider(
      new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        tilingScheme: new Cesium.WebMercatorTilingScheme(),
        maximumLevel: 18,
        credit: new Cesium.Credit(
          'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
          true,
        ),
      }),
    );
    tuneDayLayer(hdLayer);

    // Alternate Day: EOX Sentinel-2 cloudless (10 m uniform space mosaic).
    sentinelLayer = layers.addImageryProvider(
      new Cesium.WebMapTileServiceImageryProvider({
        url: `https://tiles.maps.eox.at/wmts/1.0.0/${config.eoxLayer}/default/WGS84/{TileMatrix}/{TileRow}/{TileCol}.jpg`,
        layer: config.eoxLayer,
        style: 'default',
        format: 'image/jpeg',
        tileMatrixSetID: 'WGS84',
        tilingScheme: new Cesium.GeographicTilingScheme(),
        maximumLevel: 17,
        credit: new Cesium.Credit(
          'Sentinel-2 cloudless by <a href="https://s2maps.eu">EOX IT Services GmbH</a>',
          true,
        ),
      }),
    );
    tuneDayLayer(sentinelLayer);
    sentinelLayer.show = false;

    // Night: NASA Black Marble city lights on standard WGS84 pyramid.
    nightLayer = layers.addImageryProvider(
      new Cesium.WebMapTileServiceImageryProvider({
        url: 'https://tiles.maps.eox.at/wmts/1.0.0/blackmarble/default/WGS84/{TileMatrix}/{TileRow}/{TileCol}.jpg',
        layer: 'blackmarble',
        style: 'default',
        format: 'image/jpeg',
        tileMatrixSetID: 'WGS84',
        tilingScheme: new Cesium.GeographicTilingScheme(),
        maximumLevel: 8,
        credit: new Cesium.Credit('Black Marble © NASA Earth Observatory, served by EOX', false),
      }),
    );
    tuneNightLayer(nightLayer);

    // Subtle crisp borders/coastlines overlay (off by default, toggleable).
    bordersLayer = layers.addImageryProvider(
      new Cesium.WebMapTileServiceImageryProvider({
        url: 'https://tiles.maps.eox.at/wmts/1.0.0/overlay_base_bright/default/WGS84/{TileMatrix}/{TileRow}/{TileCol}.png',
        layer: 'overlay_base_bright',
        style: 'default',
        format: 'image/png',
        tileMatrixSetID: 'WGS84',
        tilingScheme: new Cesium.GeographicTilingScheme(),
        maximumLevel: 14,
      }),
    );
    bordersLayer.alpha = 0.28;
    bordersLayer.show = false;
  }

  // Helper attached to viewer for clean imagery/overlay toggling from UI.
  viewer._imageryControl = {
    setStyle(style) {
      if (!sentinelLayer) return;
      const useSentinel = style === 'sentinel';
      hdLayer.show = !useSentinel;
      sentinelLayer.show = useSentinel;
    },
    setBorders(show) {
      if (bordersLayer) bordersLayer.show = Boolean(show);
    },
  };

  // Start over the North Atlantic with Norway, Svalbard & Arctic cleanly framed.
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(12.0, 58.0, 2.35e7),
  });

  return viewer;
}

function tuneDayLayer(layer) {
  layer.brightness = 1.04;
  layer.contrast = 1.07;
  layer.saturation = 1.08;
  layer.gamma = 0.98;
}

function tuneNightLayer(layer) {
  // Plain day/night blending across the true solar terminator.
  layer.dayAlpha = 0.0;
  layer.nightAlpha = 1.0;
  layer.brightness = 1.55; // luminous warm city lights in HDR
  layer.contrast = 1.12;
  layer.saturation = 1.15;
}
