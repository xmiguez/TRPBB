import "leaflet";

declare module "leaflet-rotate";

declare module "leaflet" {
  interface MapOptions {
    rotate?: boolean;
    bearing?: number;
    touchRotate?: boolean;
    shiftKeyRotate?: boolean;
    rotateControl?:
      | boolean
      | {
          closeOnZeroBearing?: boolean;
          position?: ControlPosition;
        };
    compassBearing?: boolean;
    touchGestures?: boolean;
  }

  interface Map {
    setBearing(theta: number): void;
    getBearing(): number;
  }

  interface MarkerOptions {
    rotation?: number;
    rotateWithView?: boolean;
  }
}
