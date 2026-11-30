/**
 * Aviation Standard Maintenance Checklist Templates
 * Fully synchronized with Fleet Service CheckType Enum:
 * [LINE_CHECK, DAILY_CHECK, A_CHECK, B_CHECK, C_CHECK, D_CHECK, ENGINE_INSPECTION, COMPONENT_REPLACEMENT]
 */
const TASK_TEMPLATES = {
  // 1. TRANSIT / DAILY CHECK (Every 24-36 Hours / Turnaround)
  DAILY_CHECK: {
    category: 'INSPECTION',
    defaultPriority: 'MEDIUM',
    titlePrefix: 'Pre-Flight & Daily Transit Check (24-Hour)',
    tasks: [
      'Visual exterior walkaround of fuselage, engine intake cowls, and empennage',
      'Check main and nose landing gear tire pressure, tread condition, and brake wear pins',
      'Inspect engine oil sight glass levels and hydraulic reservoir quantities',
      'Verify pitot probes, static ports, and angle-of-attack vanes are clean and free of covers/ice',
      'Perform flight deck emergency gear inspection (crash axe, oxygen masks, fire extinguishers)'
    ]
  },

  // 2. LINE CHECK (Every 48 Hours)
  LINE: {
    category: 'INSPECTION',
    defaultPriority: 'MEDIUM',
    titlePrefix: 'Routine Line Maintenance Check (48-Hour)',
    tasks: [
      'Visual exterior walkaround inspection of fuselage, wings, and control surfaces',
      'Inspect main and nose landing gear assemblies, tires, and brake wear indicators',
      'Check engine oil sight glass levels and hydraulic reservoir fluid quantities',
      'Verify pitot-static probes, angle-of-attack vanes, and static ports are clean and unobstructed',
      'Perform flight deck emergency equipment check and cockpit voice recorder (CVR) test'
    ]
  },
  LINE_CHECK: {
    category: 'INSPECTION',
    defaultPriority: 'MEDIUM',
    titlePrefix: 'Routine Line Maintenance Check (48-Hour)',
    tasks: [
      'Visual exterior walkaround inspection of fuselage, wings, and control surfaces',
      'Inspect main and nose landing gear assemblies, tires, and brake wear indicators',
      'Check engine oil sight glass levels and hydraulic reservoir fluid quantities',
      'Verify pitot-static probes, angle-of-attack vanes, and static ports are clean and unobstructed',
      'Perform flight deck emergency equipment check and cockpit voice recorder (CVR) test'
    ]
  },

  // 3. A-CHECK (Every 500-600 Flight Hours)
  A_CHECK: {
    category: 'PREVENTIVE',
    defaultPriority: 'HIGH',
    titlePrefix: 'Scheduled A-Check Inspection (500 Flight Hours)',
    tasks: [
      'Visual inspection of engine cowlings, fan blade leading edges, and oil filter cut check',
      'Conduct operational BIT diagnostic test on primary flight control actuators',
      'Inspect passenger cabin emergency exit lighting and emergency oxygen bottle pressures',
      'Calibrate cockpit weather radar, TCAS display, and dual VHF/HF transceiver systems',
      'Inspect Auxiliary Power Unit (APU) fuel shut-off valves and fire suppression squibs'
    ]
  },

  // 4. B-CHECK (Every 4-6 Months / Intermediate Airframe Maintenance)
  B_CHECK: {
    category: 'PREVENTIVE',
    defaultPriority: 'HIGH',
    titlePrefix: 'Intermediate B-Check Maintenance (Airframe & Controls)',
    tasks: [
      'Detailed torque check on engine pylon attachment bolts and wing root fairings',
      'Lubrication and tension check of elevator, rudder, and aileron control cables',
      'Inspect main electrical power distribution buses, transformer rectifier units, and batteries',
      'Hydraulic filter elements replacement across Green, Blue, and Yellow hydraulic circuits',
      'Inspect wing de-icing pneumatic boots / bleed air thermal anti-ice ducting for leakage'
    ]
  },

  // 5. C-CHECK (Heavy Maintenance - Every 18-24 Months / 4,000 Hours)
  C_CHECK: {
    category: 'PREVENTIVE',
    defaultPriority: 'CRITICAL',
    titlePrefix: 'Heavy Structural C-Check Maintenance (18-Month Overhaul)',
    tasks: [
      'Perform non-destructive testing (NDT) eddy current inspection on main wing spars and door frames',
      'Remove cabin sidewalls and floor panels for lower fuselage belly bilge corrosion audit',
      'Conduct full landing gear hydraulic extension/retraction swing test and emergency freefall test',
      'Overhaul flap and slat mechanical drive tracks, screw-jacks, and hydraulic PCUs',
      'Internal borescopic inspection of high-pressure compressor and turbine stage blades',
      'System recalibration of Automatic Flight Guidance Control (AFGC) and Category-III Autoland'
    ]
  },

  // 6. D-CHECK (Major Overhaul / Heavy Maintenance Visit - Every 6-10 Years)
  D_CHECK: {
    category: 'PREVENTIVE',
    defaultPriority: 'CRITICAL',
    titlePrefix: 'Major Structural D-Check (Full Aircraft Teardown & Overhaul)',
    tasks: [
      'Complete strip of exterior paint down to bare aluminum/composite skin for microscopic stress crack scan',
      'Full removal and off-wing overhaul of turbofan engines and auxiliary power unit',
      'Complete replacement of main and nose landing gear shock struts, oleo legs, and actuators',
      'Total cabin interior gutting: structural stringer, keel beam, and pressure bulkhead x-ray inspection',
      'Complete rewiring inspection and replacement of age-degraded electrical wire harnesses',
      'Post-assembly pressure hull integrity test and multi-phase pre-delivery test flight'
    ]
  },

  // 7. ENGINE INSPECTION (Dedicated Powerplant Check)
  ENGINE_INSPECTION: {
    category: 'INSPECTION',
    defaultPriority: 'HIGH',
    titlePrefix: 'Powerplant & Turbofan Engine Diagnostic Inspection',
    tasks: [
      'Full internal video borescope inspection of compressor, combustor, and turbine stages',
      'Inspect magnetic chip detectors (MCD) for ferrous debris and metal shavings in lubrication system',
      'Engine vibration survey and fan blade dynamic acoustic balancing test',
      'Operational test of Full Authority Digital Engine Control (FADEC) channels A & B',
      'Thrust reverser hydraulic actuation check and mechanical locking latch inspection'
    ]
  },

  // 8. COMPONENT REPLACEMENT (Rotable / LRU Swap)
  COMPONENT_REPLACEMENT: {
    category: 'CORRECTIVE',
    defaultPriority: 'HIGH',
    titlePrefix: 'Scheduled Rotable Component & LRU Replacement',
    tasks: [
      'De-energize electrical and hydraulic systems for target component removal',
      'Unhook and tag wire harnesses, hydraulic quick-disconnects, and pneumatic ducting',
      'Extract unserviceable LRU / component and record part serial number for core return',
      'Mount fresh serviceable component, torque mounting hardware to aviation standard specs',
      'Perform operational post-installation BITE functional check and update aircraft logbook'
    ]
  }
};

/**
 * Returns template for given check type or falls back to standard inspection
 */
function getTemplateForCheckType(checkType) {
  const normalized = String(checkType || '').trim().toUpperCase();
  return TASK_TEMPLATES[normalized] || {
    category: 'INSPECTION',
    defaultPriority: 'MEDIUM',
    titlePrefix: `General Technical Inspection (${normalized || 'ROUTINE'})`,
    tasks: [
      'Perform standard visual aircraft walkaround inspection',
      'Verify fluid levels, tire pressures, and structural integrity',
      'Conduct flight deck systems diagnostic and operational BITE test'
    ]
  };
}

module.exports = {
  TASK_TEMPLATES,
  getTemplateForCheckType
};