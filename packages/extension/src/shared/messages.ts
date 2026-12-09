import type {
  CaptureMode,
  CaptureTelemetry,
  ConsoleErrorEvent,
  NetworkErrorEvent,
  TargetElementSnapshot
} from '@reprotape/core';

export const PAGE_CHANNEL = '__reprotape_page_v1__';

export interface PairingConfig {
  port: number;
  token: string;
}

export type PageHookMessage =
  | {
      channel: typeof PAGE_CHANNEL;
      nonce: string;
      kind: 'console_error';
      payload: ConsoleErrorEvent;
    }
  | {
      channel: typeof PAGE_CHANNEL;
      nonce: string;
      kind: 'network_error';
      payload: NetworkErrorEvent;
    }
  | {
      channel: typeof PAGE_CHANNEL;
      nonce: string;
      kind: 'component_path_response';
      requestId: string;
      path: string[];
    };

export type ExtensionRuntimeMessage =
  | { type: 'START_PICKER' }
  | { type: 'START_REEL'; tabId: number }
  | { type: 'STOP_REEL' }
  | { type: 'GET_STATUS' }
  | { type: 'GET_TELEMETRY'; reset?: boolean }
  | { type: 'SET_MASKING'; active: boolean }
  | { type: 'SNAP_CAPTURED'; targetElement: TargetElementSnapshot; telemetry: CaptureTelemetry }
  | {
      type: 'OFFSCREEN_START_RECORDING';
      streamId: string;
      tabId: number;
    }
  | {
      type: 'OFFSCREEN_STOP_AND_DISPATCH';
      mode: CaptureMode;
      telemetry: CaptureTelemetry;
      screenshotDataUrl?: string;
      pairing?: PairingConfig;
    };
