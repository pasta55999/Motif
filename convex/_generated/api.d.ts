/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as blend from "../blend.js";
import type * as blendData from "../blendData.js";
import type * as blendPrompt from "../blendPrompt.js";
import type * as blendUtils from "../blendUtils.js";
import type * as discover from "../discover.js";
import type * as discoverActions from "../discoverActions.js";
import type * as discoveryPipeline from "../discoveryPipeline.js";
import type * as geocode from "../geocode.js";
import type * as oriane from "../oriane.js";
import type * as recommend from "../recommend.js";
import type * as recommendData from "../recommendData.js";
import type * as saved from "../saved.js";
import type * as savedActions from "../savedActions.js";
import type * as savedData from "../savedData.js";
import type * as taste from "../taste.js";
import type * as vision from "../vision.js";
import type * as voice from "../voice.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  blend: typeof blend;
  blendData: typeof blendData;
  blendPrompt: typeof blendPrompt;
  blendUtils: typeof blendUtils;
  discover: typeof discover;
  discoverActions: typeof discoverActions;
  discoveryPipeline: typeof discoveryPipeline;
  geocode: typeof geocode;
  oriane: typeof oriane;
  recommend: typeof recommend;
  recommendData: typeof recommendData;
  saved: typeof saved;
  savedActions: typeof savedActions;
  savedData: typeof savedData;
  taste: typeof taste;
  vision: typeof vision;
  voice: typeof voice;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
