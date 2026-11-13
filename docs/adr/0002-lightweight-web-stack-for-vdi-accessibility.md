# 2. Lightweight Web Stack (TypeScript & Three.js Low-Poly 3D) for VDI and Zero-Install Accessibility

We decided to build the game using a TypeScript web stack (Vite + Three.js client, Node.js WebSocket server) rather than a heavy engine export like Unity WebGL. This delivers a charming, low-poly 3D isometric presentation while guaranteeing:
1. Instant sub-second lobby joins via direct browser links without client installations.
2. Smooth 60 FPS rendering on remote VDI / low-spec office hardware.
3. 100% shared domain code and combat resolution logic between server and client.
4. Deterministic, millisecond-fast test and build cycles for rapid agent-driven iteration.
