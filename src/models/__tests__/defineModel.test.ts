import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { defineModel, shapeOf } from '../defineModel.ts';

const first = () => new mongoose.Schema({ title: String, active: { type: Boolean, default: true } });
const second = () => new mongoose.Schema({ title: String, status: { type: String, enum: ['not_started', 'active'], default: 'not_started' } });

test('a schema that gained a field replaces the model compiled before it', () => {
    const before = defineModel('DefineModelTask', first());
    assert.equal(before.schema.path('status'), undefined);

    const after = defineModel('DefineModelTask', second());
    assert.notEqual(after, before);
    // The old model would have dropped `status` on save; the new one keeps it.
    assert.equal(new after({ title: 'Visit', status: 'active' }).toObject().status, 'active');
    assert.equal(new before({ title: 'Visit', status: 'active' } as Record<string, unknown>).toObject().status, undefined);
});

test('an unchanged schema keeps the model that is already registered', () => {
    const one = defineModel('DefineModelSame', second());
    assert.equal(defineModel('DefineModelSame', second()), one);
});

test('the shape notices new allowed values, new fields in a list of sub-documents, and nothing else', () => {
    const base = new mongoose.Schema({ status: { type: String, enum: ['a', 'b'] }, lines: [new mongoose.Schema({ hours: Number })], tags: [String] });
    const moreValues = new mongoose.Schema({ status: { type: String, enum: ['a', 'b', 'c'] }, lines: [new mongoose.Schema({ hours: Number })], tags: [String] });
    const deeper = new mongoose.Schema({ status: { type: String, enum: ['a', 'b'] }, lines: [new mongoose.Schema({ hours: Number, note: String })], tags: [String] });
    const otherDefault = new mongoose.Schema({ status: { type: String, enum: ['a', 'b'], default: 'a' }, lines: [new mongoose.Schema({ hours: Number })], tags: [String] });
    assert.notEqual(shapeOf(base), shapeOf(moreValues));
    assert.notEqual(shapeOf(base), shapeOf(deeper));
    assert.equal(shapeOf(base), shapeOf(otherDefault));
    // What a plain list holds counts too.
    const numbers = new mongoose.Schema({ status: { type: String, enum: ['a', 'b'] }, lines: [new mongoose.Schema({ hours: Number })], tags: [Number] });
    assert.notEqual(shapeOf(base), shapeOf(numbers));
});
