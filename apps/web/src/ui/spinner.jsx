// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import "./primitives.css";

// Something is running. Never turn another icon: only this one is the same all around its centre.
export const Spinner = ({ size = 14 }) => <span className="nyp-spin"><AppIcon name="spinner" size={size} /></span>;
