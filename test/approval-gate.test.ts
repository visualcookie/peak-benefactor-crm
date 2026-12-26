// The approval gate on its own (dist/, built by npm test): it fails closed when it runs without the user.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { Public } from '@nestjs/authentication';
import { Reflector } from '@nestjs/core';
import { ApprovalGateGuard, AllowedBeforeApproval } from '../dist/documents/approval-gate.guard.js';

class Routes {
  open() {}
  signIn() {}
  me() {}
}
const decorate = (decorator: MethodDecorator, name: keyof Routes) =>
  decorator(Routes.prototype, name, Object.getOwnPropertyDescriptor(Routes.prototype, name)!);
decorate(Public(), 'signIn');
decorate(AllowedBeforeApproval(), 'me');

const context = (handler: keyof Routes, user: unknown) =>
  ({
    getType: () => 'http',
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as any;

const guard = (open: boolean) => new ApprovalGateGuard(new Reflector(), { hasOpenApprovals: async () => open } as any);
const user = { id: 1, name: 'A', email: 'a@example.test', role: 'sales' };

test('a public route passes without a user', async () => {
  assert.equal(await guard(true).canActivate(context('signIn', undefined)), true);
});

test('any other route without a user fails closed (the guard ran before authentication)', async () => {
  await assert.rejects(guard(false).canActivate(context('open', undefined)), { status: 500 });
  await assert.rejects(guard(false).canActivate(context('me', undefined)), { status: 500 });
});

test('a signed-in member with open approvals gets 403 approval_required, except on the allowed routes', async () => {
  await assert.rejects(guard(true).canActivate(context('open', user)), (e: any) => {
    assert.equal(e.status, 403);
    assert.equal(e.getResponse().code, 'approval_required');
    return true;
  });
  assert.equal(await guard(true).canActivate(context('me', user)), true);
  assert.equal(await guard(false).canActivate(context('open', user)), true);
});
