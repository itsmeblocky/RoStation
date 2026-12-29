// SPDX-License-Identifier: AGPL-3.0-only
import { api, state, setSetting, pushNotification } from '../state.js';
import { profiles, activeProfileId, updateProfile, hasPasscode } from '../profiles.js';
import { manageProfilePasscode } from '../ui/passcode.js';
import { optionsMenu, confirmDialog, infoDialog } from '../ui/dialogs.js';
import { t } from '../i18n.js';

function active() { return profiles().find(p => p.id === activeProfileId()); }

export async function linkSteam(p = active(), anchor) {
  // Roblox-only launcher: no Steam linking
  return;
}

export async function checkSteamAccount(automatic = false) {
  // Roblox-only launcher: no Steam account checks
  return;
}

async function sync() {
  // Roblox-only launcher: no Steam library refresh
  return;
}

export function profileRows(setup = false) {
  const p = active();
  const rows = [
    {type:'action',label:'Login Passcode',value:hasPasscode(p)?'On':'Off', run: el => manageProfilePasscode(p,el)}
  ];
  if (setup) return [{type:'text',key:'profileName',label:'Profile Name'}, ...rows];
  return rows;
}
