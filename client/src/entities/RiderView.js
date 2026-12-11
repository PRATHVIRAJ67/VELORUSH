// Binds a physics/network state to a CyclistModel in the world.
import * as THREE from 'three';
import { CyclistModel } from './CyclistModel.js';
import { makeNameTag, canvas, toTexture } from '../world/textures.js';

let blobTex = null;
function blobTexture() {
  if (blobTex) return blobTex;
  const c = canvas(64, 128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 64, 4, 32, 64, 60);
  g.addColorStop(0, 'rgba(0,0,0,0.75)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.save();
  ctx.scale(1, 1);
  ctx.fillRect(0, 0, 64, 128);
  ctx.restore();
  blobTex = toTexture(c, { wrap: false, srgb: false });
  return blobTex;
}
import { wrapAngle } from '@shared/math.js';
import { isMobile } from '../core/device.js';

// riders farther than this from the camera skip the shadow map (they keep the soft contact shadow)
const SHADOW_LOD_M = 30;
// small parts (pedals, cranks, cables, bottle, glasses…) are hidden beyond this: phones draw riders
// much smaller, so they switch earlier (each hidden part is one draw call less per rider)
const DETAIL_LOD_M = isMobile() ? 25 : 45;

const _w = {};
const _c = {};
// stunt mode only: rotations about the bike's centre of mass (racing never sets st.trick)
const _qBase = new THREE.Quaternion();
const _qTrick = new THREE.Quaternion();
const _eBase = new THREE.Euler();
const _eTrick = new THREE.Euler();
const _cBase = new THREE.Vector3();
const _cRot = new THREE.Vector3();
const COM = 0.8;
const _cb = {};
const _cg = {};

export class RiderView {
  constructor(scene, track, { name = 'Rider', look = {}, isLocal = false, ghost = false, night = false } = {}) {
    this.scene = scene;
    this.track = track;
    this.isLocal = isLocal;
    this.ghost = ghost;
    this.model = new CyclistModel(look);
    if (ghost) this.model.setGhost(true);
    scene.add(this.model.root);
    this.position = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.pitch = 0;
    this.tagTex = makeNameTag(name, look.jersey || '#ff5a1f');
    const mat = new THREE.SpriteMaterial({ map: this.tagTex, depthTest: true, depthWrite: false, transparent: true, fog: false });
    this.tag = new THREE.Sprite(mat);
    this.tag.scale.set(2.2, 0.55, 1);
    this.tag.position.y = 2.25;
    this.tag.visible = !isLocal && !ghost;
    this.tag.renderOrder = 10;
    this.model.root.add(this.tag);
    this.visible = true;
    if (night) {
      const front = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), new THREE.MeshBasicMaterial({ color: '#fffbe8' }));
      front.position.set(0, 0.86, 0.5);
      const rear = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff2020' }));
      rear.position.set(0, 0.84, -0.33);
      this.model.body.add(front, rear);
      if (isLocal) {
        // real headlight for the player: lights the road ahead
        const lamp = new THREE.SpotLight('#fff4de', 60, 55, 0.5, 0.55, 1.6);
        lamp.position.set(0, 0.9, 0.5);
        lamp.target.position.set(0, -2, 12);
        this.model.root.add(lamp, lamp.target);
      }
    }
    // soft contact shadow keeps the bike grounded (also on LOW with shadow maps off)
    this.blob = new THREE.Mesh(
      new THREE.PlaneGeometry(0.75, 2.0).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: ghost ? 0 : 0.55, polygonOffset: true, polygonOffsetFactor: -4 }),
    );
    this.blob.renderOrder = 1;
    scene.add(this.blob);
  }

  setName(name, color) {
    this.tagTex.dispose();
    this.tagTex = makeNameTag(name, color);
    this.tag.material.map = this.tagTex;
    this.tag.material.needsUpdate = true;
  }

  update(st, dt, time, camPos) {
    // stunt crash (CrashAnim): its own short animation until the respawn
    if (st.trick?.crash) return this._crashUpdate(st.trick.crash, dt, time, camPos);
    if (this._crashing) this._endCrash();
    const w = this.track.toWorld(st.s, st.d, _w);
    this.position.set(w.x, st.y, w.z);
    const root = this.model.root;
    root.position.copy(this.position);
    const c = this.track.sample(st.s, _c);
    const rel = wrapAngle(st.yaw - c.head);
    let pitchT = -Math.atan(c.slope * Math.cos(rel));
    if (st.airborne && st.v > 1) pitchT = -Math.atan2(st.vy || 0, st.v) * 0.6;
    this.pitch += (pitchT - this.pitch) * Math.min(1, dt * 10);
    root.rotation.set(this.pitch, st.yaw, 0, 'YXZ');
    const tr = st.trick;
    if (tr && (tr.pitch || tr.spin)) {
      // flips (local X) and spins (local Y) turn the bike around its centre, not the tyre contact
      _qBase.setFromEuler(_eBase.set(this.pitch, st.yaw, 0, 'YXZ'));
      _qTrick.setFromEuler(_eTrick.set(-tr.pitch, tr.spin, 0, 'YXZ'));
      root.quaternion.copy(_qBase).multiply(_qTrick);
      _cBase.set(0, COM, 0).applyQuaternion(_qBase);
      _cRot.set(0, COM, 0).applyQuaternion(root.quaternion);
      root.position.add(_cBase).sub(_cRot);
    }
    const groundY = c.y + this.track.rampHeight(st.s, st.d);
    const h = Math.max(0, st.y - groundY);
    this.blob.position.set(w.x, groundY + 0.06, w.z);
    this.blob.rotation.set(0, st.yaw, 0);
    this.blob.scale.setScalar(1 + h * 0.25);
    this.blob.material.opacity = (this.ghost ? 0 : 0.55) * Math.max(0, 1 - h * 0.35);
    this.forward.set(Math.sin(st.yaw), 0, Math.cos(st.yaw));
    this.model.pose(
      {
        crank: st.crank,
        wheel: st.wheel,
        steer: st.steer,
        lean: st.lean,
        v: st.v,
        // riders stand on the pedals to launch from low speed
        sprinting: st.sprinting || (st.throttle > 0.5 && st.v > 0.3 && st.v < 7.5 && !st.airborne),
        braking: st.brake > 0.1,
        brakeT: st.brakeT ?? st.brake ?? 0,
        celebrate: !!st.celebrate,
        airborne: st.airborne,
        landing: st.landing || 0,
        bump: st.bump || 0,
        throttle: st.throttle,
      },
      dt,
      time,
    );
    if (camPos) {
      const d2 = camPos.distanceToSquared(this.position);
      this.model.setDetail(this.isLocal || d2 < DETAIL_LOD_M * DETAIL_LOD_M);
      this.model.setShadows(this.isLocal || d2 < SHADOW_LOD_M * SHADOW_LOD_M);
    }
    if (camPos && !this.isLocal) {
      const d = camPos.distanceTo(this.position);
      this.tag.visible = d < 140 && this.visible;
      const k = Math.max(1, d / 30);
      this.tag.scale.set(2.2 * k, 0.55 * k, 1);
    }
  }

  _crashUpdate(C, dt, time, camPos) {
    this._crashing = true;
    const model = this.model;
    C.update(dt);
    const fit = model.crashRoll(C.side);
    const maxRoll = fit.roll;
    const B = C.bike(maxRoll, _cb);
    const w = this.track.toWorld(B.s, B.d, _w);
    const root = model.root;
    // lying on its side: the tyre sidewalls touch the deck, not sink into it
    root.position.set(w.x, B.y + (C.kind === 'fall' ? 0 : fit.lift * Math.min(1, Math.abs(B.roll) / maxRoll)), w.z);
    root.rotation.set(B.pitch, B.yaw, 0, 'YXZ');
    const fall = C.kind === 'fall';
    const deckY = C.groundAt(B.s, B.d);
    // the camera frames bike and rider together (from the deck while they drop into the sky)
    if (fall) this.position.set(w.x, deckY, w.z);
    else {
      // lean towards the rider when they end up behind the bike (closer to the camera)
      const behind = (C.rx - w.x) * Math.sin(C.yaw) + (C.rz - w.z) * Math.cos(C.yaw) < 0;
      const k = behind ? 0.55 : 0.3;
      this.position.set(w.x + (C.rx - w.x) * k, B.y + (C.groundAt(C.rs_, C.rd_) - B.y) * k, w.z + (C.rz - w.z) * k);
    }
    this.pitch = 0;
    this.forward.set(Math.sin(B.yaw), 0, Math.cos(B.yaw));
    model.pose(
      { crank: 0, crankTo: model.crashCrank(B.roll || C.side), wheel: B.wheel, steer: B.steer, lean: B.roll, v: 0, sprinting: false, braking: false, brakeT: 0, celebrate: false, airborne: false, landing: 0, bump: 0, throttle: 0 },
      dt,
      time,
    );
    root.updateMatrixWorld(true);
    model.crashPose(C, dt);
    // contact shadows: the fallen bike, and the rider lying beside it
    const r = Math.abs(B.roll) / maxRoll;
    this.blob.visible = this.visible && !fall;
    this.blob.position.set(w.x, deckY + 0.06, w.z);
    this.blob.rotation.set(0, B.yaw, 0);
    this.blob.scale.set(1 + r * 0.7, 1, 1);
    this.blob.material.opacity = this.ghost ? 0 : 0.55;
    if (!this.blob2) {
      this.blob2 = new THREE.Mesh(this.blob.geometry, this.blob.material.clone());
      this.blob2.renderOrder = 1;
      this.scene.add(this.blob2);
    }
    const g = C.riderGround(_cg);
    const above = Math.max(0, C.ry - g.y - 0.15);
    this.blob2.visible = this.visible && !fall && !this.ghost;
    this.blob2.position.set(g.x, g.y + 0.065, g.z);
    this.blob2.rotation.set(0, g.yaw, 0);
    this.blob2.scale.set(1.1, 0.45 + 0.55 * g.lying, 1);
    this.blob2.material.opacity = 0.5 * Math.max(0, 1 - above * 0.4);
    if (camPos) {
      const d2 = camPos.distanceToSquared(this.position);
      model.setDetail(this.isLocal || d2 < DETAIL_LOD_M * DETAIL_LOD_M);
      model.setShadows(this.isLocal || d2 < SHADOW_LOD_M * SHADOW_LOD_M);
    }
    if (camPos && !this.isLocal) this.tag.visible = camPos.distanceTo(this.position) < 140 && this.visible;
  }

  _endCrash() {
    this._crashing = false;
    this.model.endCrash();
    if (this.blob2) this.blob2.visible = false;
    this.blob.visible = this.visible;
    this.blob.scale.set(1, 1, 1);
  }

  setVisible(v) {
    this.visible = v;
    this.model.root.visible = v;
    this.blob.visible = v;
  }

  dispose() {
    this.scene.remove(this.model.root);
    this.scene.remove(this.blob);
    this.blob.geometry.dispose();
    this.blob.material.dispose();
    if (this.blob2) {
      this.scene.remove(this.blob2);
      this.blob2.material.dispose();
    }
    this.model.root.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    this.model.dispose();
    this.tagTex.dispose();
  }
}
