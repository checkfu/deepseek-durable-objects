import { a as DeepSeekImageAdmissionError, i as forkSessionLog, n as openDeepSeekSession, o as SessionId, r as scopedDeepSeekStorage, t as DeepSeekBusy } from "./DeepSeek-D6rUKADu.js";
import { a as decodeJsonObject, o as isJsonObject } from "./WorkerdTransport-BnKt2ApS.js";
import { isDurableObjectMemoryLimitReset } from "agents";
import { LifecycleCapability } from "agents/lifecycle";
// node_modules/@cfworker/json-schema/dist/esm/deep-compare-strict.js
function deepCompareStrict(a, b) {
	const typeofa = typeof a;
	if (typeofa !== typeof b) return false;
	if (Array.isArray(a)) {
		if (!Array.isArray(b)) return false;
		const length = a.length;
		if (length !== b.length) return false;
		for (let i = 0; i < length; i++) if (!deepCompareStrict(a[i], b[i])) return false;
		return true;
	}
	if (typeofa === "object") {
		if (!a || !b) return a === b;
		const aKeys = Object.keys(a);
		const bKeys = Object.keys(b);
		if (aKeys.length !== bKeys.length) return false;
		for (const k of aKeys) if (!deepCompareStrict(a[k], b[k])) return false;
		return true;
	}
	return a === b;
}
// node_modules/@cfworker/json-schema/dist/esm/pointer.js
function encodePointer(p) {
	return encodeURI(escapePointer(p));
}
function escapePointer(p) {
	return p.replace(/~/g, "~0").replace(/\//g, "~1");
}
// node_modules/@cfworker/json-schema/dist/esm/dereference.js
const schemaArrayKeyword = {
	prefixItems: true,
	items: true,
	allOf: true,
	anyOf: true,
	oneOf: true
};
const schemaMapKeyword = {
	$defs: true,
	definitions: true,
	properties: true,
	patternProperties: true,
	dependentSchemas: true
};
const ignoredKeyword = {
	id: true,
	$id: true,
	$ref: true,
	$schema: true,
	$anchor: true,
	$vocabulary: true,
	$comment: true,
	default: true,
	enum: true,
	const: true,
	required: true,
	type: true,
	maximum: true,
	minimum: true,
	exclusiveMaximum: true,
	exclusiveMinimum: true,
	multipleOf: true,
	maxLength: true,
	minLength: true,
	pattern: true,
	format: true,
	maxItems: true,
	minItems: true,
	uniqueItems: true,
	maxProperties: true,
	minProperties: true
};
let initialBaseURI = typeof self !== "undefined" && self.location && self.location.origin !== "null" ? new URL(self.location.origin + self.location.pathname + location.search) : new URL("https://github.com/cfworker");
function dereference(schema, lookup = Object.create(null), baseURI = initialBaseURI, basePointer = "") {
	if (schema && typeof schema === "object" && !Array.isArray(schema)) {
		const id = schema.$id || schema.id;
		if (id) {
			const url = new URL(id, baseURI.href);
			if (url.hash.length > 1) lookup[url.href] = schema;
			else {
				url.hash = "";
				if (basePointer === "") baseURI = url;
				else dereference(schema, lookup, baseURI);
			}
		}
	} else if (schema !== true && schema !== false) return lookup;
	const schemaURI = baseURI.href + (basePointer ? "#" + basePointer : "");
	if (lookup[schemaURI] !== void 0) throw new Error(`Duplicate schema URI "${schemaURI}".`);
	lookup[schemaURI] = schema;
	if (schema === true || schema === false) return lookup;
	if (schema.__absolute_uri__ === void 0) Object.defineProperty(schema, "__absolute_uri__", {
		enumerable: false,
		value: schemaURI
	});
	if (schema.$ref && schema.__absolute_ref__ === void 0) {
		const url = new URL(schema.$ref, baseURI.href);
		url.hash = url.hash;
		Object.defineProperty(schema, "__absolute_ref__", {
			enumerable: false,
			value: url.href
		});
	}
	if (schema.$recursiveRef && schema.__absolute_recursive_ref__ === void 0) {
		const url = new URL(schema.$recursiveRef, baseURI.href);
		url.hash = url.hash;
		Object.defineProperty(schema, "__absolute_recursive_ref__", {
			enumerable: false,
			value: url.href
		});
	}
	if (schema.$anchor) {
		const url = new URL("#" + schema.$anchor, baseURI.href);
		lookup[url.href] = schema;
	}
	for (let key in schema) {
		if (ignoredKeyword[key]) continue;
		const keyBase = `${basePointer}/${encodePointer(key)}`;
		const subSchema = schema[key];
		if (Array.isArray(subSchema)) {
			if (schemaArrayKeyword[key]) {
				const length = subSchema.length;
				for (let i = 0; i < length; i++) dereference(subSchema[i], lookup, baseURI, `${keyBase}/${i}`);
			}
		} else if (schemaMapKeyword[key]) for (let subKey in subSchema) dereference(subSchema[subKey], lookup, baseURI, `${keyBase}/${encodePointer(subKey)}`);
		else dereference(subSchema, lookup, baseURI, keyBase);
	}
	return lookup;
}
// node_modules/@cfworker/json-schema/dist/esm/format.js
const DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
const DAYS = [
	0,
	31,
	28,
	31,
	30,
	31,
	30,
	31,
	31,
	30,
	31,
	30,
	31
];
const TIME = /^(\d\d):(\d\d):(\d\d)(\.\d+)?(z|[+-]\d\d(?::?\d\d)?)?$/i;
const HOSTNAME = /^(?=.{1,253}\.?$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[-0-9a-z]{0,61}[0-9a-z])?)*\.?$/i;
const URIREF = /^(?:[a-z][a-z0-9+\-.]*:)?(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'"()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*)?(?:\?(?:[a-z0-9\-._~!$&'"()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'"()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
const URITEMPLATE = /^(?:(?:[^\x00-\x20"'<>%\\^`{|}]|%[0-9a-f]{2})|\{[+#./;?&=,!@|]?(?:[a-z0-9_]|%[0-9a-f]{2})+(?::[1-9][0-9]{0,3}|\*)?(?:,(?:[a-z0-9_]|%[0-9a-f]{2})+(?::[1-9][0-9]{0,3}|\*)?)*\})*$/i;
const URL_ = /^(?:(?:https?|ftp):\/\/)(?:\S+(?::\S*)?@)?(?:(?!10(?:\.\d{1,3}){3})(?!127(?:\.\d{1,3}){3})(?!169\.254(?:\.\d{1,3}){2})(?!192\.168(?:\.\d{1,3}){2})(?!172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(?:[1-9]\d?|1\d\d|2[01]\d|22[0-3])(?:\.(?:1?\d{1,2}|2[0-4]\d|25[0-5])){2}(?:\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4]))|(?:(?:[a-z\u{00a1}-\u{ffff}0-9]+-?)*[a-z\u{00a1}-\u{ffff}0-9]+)(?:\.(?:[a-z\u{00a1}-\u{ffff}0-9]+-?)*[a-z\u{00a1}-\u{ffff}0-9]+)*(?:\.(?:[a-z\u{00a1}-\u{ffff}]{2,})))(?::\d{2,5})?(?:\/[^\s]*)?$/iu;
const UUID = /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const JSON_POINTER = /^(?:\/(?:[^~/]|~0|~1)*)*$/;
const JSON_POINTER_URI_FRAGMENT = /^#(?:\/(?:[a-z0-9_\-.!$&'()*+,;:=@]|%[0-9a-f]{2}|~0|~1)*)*$/i;
const RELATIVE_JSON_POINTER = /^(?:0|[1-9][0-9]*)(?:#|(?:\/(?:[^~/]|~0|~1)*)*)$/;
const EMAIL = (input) => {
	if (input[0] === "\"") return false;
	const [name, host, ...rest] = input.split("@");
	if (!name || !host || rest.length !== 0 || name.length > 64 || host.length > 253) return false;
	if (name[0] === "." || name.endsWith(".") || name.includes("..")) return false;
	if (!/^[a-z0-9.-]+$/i.test(host) || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(name)) return false;
	return host.split(".").every((part) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
};
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;
const IPV6 = /^((([0-9a-f]{1,4}:){7}([0-9a-f]{1,4}|:))|(([0-9a-f]{1,4}:){6}(:[0-9a-f]{1,4}|((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9a-f]{1,4}:){5}(((:[0-9a-f]{1,4}){1,2})|:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9a-f]{1,4}:){4}(((:[0-9a-f]{1,4}){1,3})|((:[0-9a-f]{1,4})?:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){3}(((:[0-9a-f]{1,4}){1,4})|((:[0-9a-f]{1,4}){0,2}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){2}(((:[0-9a-f]{1,4}){1,5})|((:[0-9a-f]{1,4}){0,3}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){1}(((:[0-9a-f]{1,4}){1,6})|((:[0-9a-f]{1,4}){0,4}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(:(((:[0-9a-f]{1,4}){1,7})|((:[0-9a-f]{1,4}){0,5}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:)))$/i;
const DURATION = (input) => input.length > 1 && input.length < 80 && (/^P\d+([.,]\d+)?W$/.test(input) || /^P[\dYMDTHS]*(\d[.,]\d+)?[YMDHS]$/.test(input) && /^P([.,\d]+Y)?([.,\d]+M)?([.,\d]+D)?(T([.,\d]+H)?([.,\d]+M)?([.,\d]+S)?)?$/.test(input));
function bind(r) {
	return r.test.bind(r);
}
const format = {
	date,
	time: time.bind(void 0, false),
	"date-time": date_time,
	duration: DURATION,
	uri,
	"uri-reference": bind(URIREF),
	"uri-template": bind(URITEMPLATE),
	url: bind(URL_),
	email: EMAIL,
	hostname: bind(HOSTNAME),
	ipv4: bind(IPV4),
	ipv6: bind(IPV6),
	regex,
	uuid: bind(UUID),
	"json-pointer": bind(JSON_POINTER),
	"json-pointer-uri-fragment": bind(JSON_POINTER_URI_FRAGMENT),
	"relative-json-pointer": bind(RELATIVE_JSON_POINTER)
};
function isLeapYear(year) {
	return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
function date(str) {
	const matches = str.match(DATE);
	if (!matches) return false;
	const year = +matches[1];
	const month = +matches[2];
	const day = +matches[3];
	return month >= 1 && month <= 12 && day >= 1 && day <= (month == 2 && isLeapYear(year) ? 29 : DAYS[month]);
}
function time(full, str) {
	const matches = str.match(TIME);
	if (!matches) return false;
	const hour = +matches[1];
	const minute = +matches[2];
	const second = +matches[3];
	const timeZone = !!matches[5];
	return (hour <= 23 && minute <= 59 && second <= 59 || hour == 23 && minute == 59 && second == 60) && (!full || timeZone);
}
const DATE_TIME_SEPARATOR = /t|\s/i;
function date_time(str) {
	const dateTime = str.split(DATE_TIME_SEPARATOR);
	return dateTime.length == 2 && date(dateTime[0]) && time(true, dateTime[1]);
}
const NOT_URI_FRAGMENT = /\/|:/;
const URI_PATTERN = /^(?:[a-z][a-z0-9+\-.]*:)(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)(?:\?(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
function uri(str) {
	return NOT_URI_FRAGMENT.test(str) && URI_PATTERN.test(str);
}
const Z_ANCHOR = /[^\\]\\Z/;
function regex(str) {
	if (Z_ANCHOR.test(str)) return false;
	try {
		new RegExp(str, "u");
		return true;
	} catch (e) {
		return false;
	}
}
// node_modules/@cfworker/json-schema/dist/esm/ucs2-length.js
function ucs2length(s) {
	let result = 0;
	let length = s.length;
	let index = 0;
	let charCode;
	while (index < length) {
		result++;
		charCode = s.charCodeAt(index++);
		if (charCode >= 55296 && charCode <= 56319 && index < length) {
			charCode = s.charCodeAt(index);
			if ((charCode & 64512) == 56320) index++;
		}
	}
	return result;
}
// node_modules/@cfworker/json-schema/dist/esm/validate.js
function validate(instance, schema, draft = "2019-09", lookup = dereference(schema), shortCircuit = true, recursiveAnchor = null, instanceLocation = "#", schemaLocation = "#", evaluated = Object.create(null)) {
	if (schema === true) return {
		valid: true,
		errors: []
	};
	if (schema === false) return {
		valid: false,
		errors: [{
			instanceLocation,
			keyword: "false",
			keywordLocation: instanceLocation,
			error: "False boolean schema."
		}]
	};
	const rawInstanceType = typeof instance;
	let instanceType;
	switch (rawInstanceType) {
		case "boolean":
		case "number":
		case "string":
			instanceType = rawInstanceType;
			break;
		case "object":
			if (instance === null) instanceType = "null";
			else if (Array.isArray(instance)) instanceType = "array";
			else instanceType = "object";
			break;
		default: throw new Error(`Instances of "${rawInstanceType}" type are not supported.`);
	}
	const { $ref, $recursiveRef, $recursiveAnchor, type: $type, const: $const, enum: $enum, required: $required, not: $not, anyOf: $anyOf, allOf: $allOf, oneOf: $oneOf, if: $if, then: $then, else: $else, format: $format, properties: $properties, patternProperties: $patternProperties, additionalProperties: $additionalProperties, unevaluatedProperties: $unevaluatedProperties, minProperties: $minProperties, maxProperties: $maxProperties, propertyNames: $propertyNames, dependentRequired: $dependentRequired, dependentSchemas: $dependentSchemas, dependencies: $dependencies, prefixItems: $prefixItems, items: $items, additionalItems: $additionalItems, unevaluatedItems: $unevaluatedItems, contains: $contains, minContains: $minContains, maxContains: $maxContains, minItems: $minItems, maxItems: $maxItems, uniqueItems: $uniqueItems, minimum: $minimum, maximum: $maximum, exclusiveMinimum: $exclusiveMinimum, exclusiveMaximum: $exclusiveMaximum, multipleOf: $multipleOf, minLength: $minLength, maxLength: $maxLength, pattern: $pattern, __absolute_ref__, __absolute_recursive_ref__ } = schema;
	const errors = [];
	if ($recursiveAnchor === true && recursiveAnchor === null) recursiveAnchor = schema;
	if ($recursiveRef === "#") {
		const refSchema = recursiveAnchor === null ? lookup[__absolute_recursive_ref__] : recursiveAnchor;
		const keywordLocation = `${schemaLocation}/$recursiveRef`;
		const result = validate(instance, recursiveAnchor === null ? schema : recursiveAnchor, draft, lookup, shortCircuit, refSchema, instanceLocation, keywordLocation, evaluated);
		if (!result.valid) errors.push({
			instanceLocation,
			keyword: "$recursiveRef",
			keywordLocation,
			error: "A subschema had errors."
		}, ...result.errors);
	}
	if ($ref !== void 0) {
		const refSchema = lookup[__absolute_ref__ || $ref];
		if (refSchema === void 0) {
			let message = `Unresolved $ref "${$ref}".`;
			if (__absolute_ref__ && __absolute_ref__ !== $ref) message += `  Absolute URI "${__absolute_ref__}".`;
			message += `\nKnown schemas:\n- ${Object.keys(lookup).join("\n- ")}`;
			throw new Error(message);
		}
		const keywordLocation = `${schemaLocation}/$ref`;
		const result = validate(instance, refSchema, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, keywordLocation, evaluated);
		if (!result.valid) errors.push({
			instanceLocation,
			keyword: "$ref",
			keywordLocation,
			error: "A subschema had errors."
		}, ...result.errors);
		if (draft === "4" || draft === "7") return {
			valid: errors.length === 0,
			errors
		};
	}
	if (Array.isArray($type)) {
		let length = $type.length;
		let valid = false;
		for (let i = 0; i < length; i++) if (instanceType === $type[i] || $type[i] === "integer" && instanceType === "number" && instance % 1 === 0 && instance === instance) {
			valid = true;
			break;
		}
		if (!valid) errors.push({
			instanceLocation,
			keyword: "type",
			keywordLocation: `${schemaLocation}/type`,
			error: `Instance type "${instanceType}" is invalid. Expected "${$type.join("\", \"")}".`
		});
	} else if ($type === "integer") {
		if (instanceType !== "number" || instance % 1 || instance !== instance) errors.push({
			instanceLocation,
			keyword: "type",
			keywordLocation: `${schemaLocation}/type`,
			error: `Instance type "${instanceType}" is invalid. Expected "${$type}".`
		});
	} else if ($type !== void 0 && instanceType !== $type) errors.push({
		instanceLocation,
		keyword: "type",
		keywordLocation: `${schemaLocation}/type`,
		error: `Instance type "${instanceType}" is invalid. Expected "${$type}".`
	});
	if ($const !== void 0) {
		if (instanceType === "object" || instanceType === "array") {
			if (!deepCompareStrict(instance, $const)) errors.push({
				instanceLocation,
				keyword: "const",
				keywordLocation: `${schemaLocation}/const`,
				error: `Instance does not match ${JSON.stringify($const)}.`
			});
		} else if (instance !== $const) errors.push({
			instanceLocation,
			keyword: "const",
			keywordLocation: `${schemaLocation}/const`,
			error: `Instance does not match ${JSON.stringify($const)}.`
		});
	}
	if ($enum !== void 0) {
		if (instanceType === "object" || instanceType === "array") {
			if (!$enum.some((value) => deepCompareStrict(instance, value))) errors.push({
				instanceLocation,
				keyword: "enum",
				keywordLocation: `${schemaLocation}/enum`,
				error: `Instance does not match any of ${JSON.stringify($enum)}.`
			});
		} else if (!$enum.some((value) => instance === value)) errors.push({
			instanceLocation,
			keyword: "enum",
			keywordLocation: `${schemaLocation}/enum`,
			error: `Instance does not match any of ${JSON.stringify($enum)}.`
		});
	}
	if ($not !== void 0) {
		const keywordLocation = `${schemaLocation}/not`;
		if (validate(instance, $not, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, keywordLocation).valid) errors.push({
			instanceLocation,
			keyword: "not",
			keywordLocation,
			error: "Instance matched \"not\" schema."
		});
	}
	let subEvaluateds = [];
	if ($anyOf !== void 0) {
		const keywordLocation = `${schemaLocation}/anyOf`;
		const errorsLength = errors.length;
		let anyValid = false;
		for (let i = 0; i < $anyOf.length; i++) {
			const subSchema = $anyOf[i];
			const subEvaluated = Object.create(evaluated);
			const result = validate(instance, subSchema, draft, lookup, shortCircuit, $recursiveAnchor === true ? recursiveAnchor : null, instanceLocation, `${keywordLocation}/${i}`, subEvaluated);
			errors.push(...result.errors);
			anyValid = anyValid || result.valid;
			if (result.valid) subEvaluateds.push(subEvaluated);
		}
		if (anyValid) errors.length = errorsLength;
		else errors.splice(errorsLength, 0, {
			instanceLocation,
			keyword: "anyOf",
			keywordLocation,
			error: "Instance does not match any subschemas."
		});
	}
	if ($allOf !== void 0) {
		const keywordLocation = `${schemaLocation}/allOf`;
		const errorsLength = errors.length;
		let allValid = true;
		for (let i = 0; i < $allOf.length; i++) {
			const subSchema = $allOf[i];
			const subEvaluated = Object.create(evaluated);
			const result = validate(instance, subSchema, draft, lookup, shortCircuit, $recursiveAnchor === true ? recursiveAnchor : null, instanceLocation, `${keywordLocation}/${i}`, subEvaluated);
			errors.push(...result.errors);
			allValid = allValid && result.valid;
			if (result.valid) subEvaluateds.push(subEvaluated);
		}
		if (allValid) errors.length = errorsLength;
		else errors.splice(errorsLength, 0, {
			instanceLocation,
			keyword: "allOf",
			keywordLocation,
			error: `Instance does not match every subschema.`
		});
	}
	if ($oneOf !== void 0) {
		const keywordLocation = `${schemaLocation}/oneOf`;
		const errorsLength = errors.length;
		const matches = $oneOf.filter((subSchema, i) => {
			const subEvaluated = Object.create(evaluated);
			const result = validate(instance, subSchema, draft, lookup, shortCircuit, $recursiveAnchor === true ? recursiveAnchor : null, instanceLocation, `${keywordLocation}/${i}`, subEvaluated);
			errors.push(...result.errors);
			if (result.valid) subEvaluateds.push(subEvaluated);
			return result.valid;
		}).length;
		if (matches === 1) errors.length = errorsLength;
		else errors.splice(errorsLength, 0, {
			instanceLocation,
			keyword: "oneOf",
			keywordLocation,
			error: `Instance does not match exactly one subschema (${matches} matches).`
		});
	}
	if (instanceType === "object" || instanceType === "array") Object.assign(evaluated, ...subEvaluateds);
	if ($if !== void 0) {
		const keywordLocation = `${schemaLocation}/if`;
		if (validate(instance, $if, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, keywordLocation, evaluated).valid) {
			if ($then !== void 0) {
				const thenResult = validate(instance, $then, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${schemaLocation}/then`, evaluated);
				if (!thenResult.valid) errors.push({
					instanceLocation,
					keyword: "if",
					keywordLocation,
					error: `Instance does not match "then" schema.`
				}, ...thenResult.errors);
			}
		} else if ($else !== void 0) {
			const elseResult = validate(instance, $else, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${schemaLocation}/else`, evaluated);
			if (!elseResult.valid) errors.push({
				instanceLocation,
				keyword: "if",
				keywordLocation,
				error: `Instance does not match "else" schema.`
			}, ...elseResult.errors);
		}
	}
	if (instanceType === "object") {
		if ($required !== void 0) {
			for (const key of $required) if (!(key in instance)) errors.push({
				instanceLocation,
				keyword: "required",
				keywordLocation: `${schemaLocation}/required`,
				error: `Instance does not have required property "${key}".`
			});
		}
		const keys = Object.keys(instance);
		if ($minProperties !== void 0 && keys.length < $minProperties) errors.push({
			instanceLocation,
			keyword: "minProperties",
			keywordLocation: `${schemaLocation}/minProperties`,
			error: `Instance does not have at least ${$minProperties} properties.`
		});
		if ($maxProperties !== void 0 && keys.length > $maxProperties) errors.push({
			instanceLocation,
			keyword: "maxProperties",
			keywordLocation: `${schemaLocation}/maxProperties`,
			error: `Instance does not have at least ${$maxProperties} properties.`
		});
		if ($propertyNames !== void 0) {
			const keywordLocation = `${schemaLocation}/propertyNames`;
			for (const key in instance) {
				const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
				const result = validate(key, $propertyNames, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, keywordLocation);
				if (!result.valid) errors.push({
					instanceLocation,
					keyword: "propertyNames",
					keywordLocation,
					error: `Property name "${key}" does not match schema.`
				}, ...result.errors);
			}
		}
		if ($dependentRequired !== void 0) {
			const keywordLocation = `${schemaLocation}/dependantRequired`;
			for (const key in $dependentRequired) if (key in instance) {
				const required = $dependentRequired[key];
				for (const dependantKey of required) if (!(dependantKey in instance)) errors.push({
					instanceLocation,
					keyword: "dependentRequired",
					keywordLocation,
					error: `Instance has "${key}" but does not have "${dependantKey}".`
				});
			}
		}
		if ($dependentSchemas !== void 0) for (const key in $dependentSchemas) {
			const keywordLocation = `${schemaLocation}/dependentSchemas`;
			if (key in instance) {
				const result = validate(instance, $dependentSchemas[key], draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${keywordLocation}/${encodePointer(key)}`, evaluated);
				if (!result.valid) errors.push({
					instanceLocation,
					keyword: "dependentSchemas",
					keywordLocation,
					error: `Instance has "${key}" but does not match dependant schema.`
				}, ...result.errors);
			}
		}
		if ($dependencies !== void 0) {
			const keywordLocation = `${schemaLocation}/dependencies`;
			for (const key in $dependencies) if (key in instance) {
				const propsOrSchema = $dependencies[key];
				if (Array.isArray(propsOrSchema)) {
					for (const dependantKey of propsOrSchema) if (!(dependantKey in instance)) errors.push({
						instanceLocation,
						keyword: "dependencies",
						keywordLocation,
						error: `Instance has "${key}" but does not have "${dependantKey}".`
					});
				} else {
					const result = validate(instance, propsOrSchema, draft, lookup, shortCircuit, recursiveAnchor, instanceLocation, `${keywordLocation}/${encodePointer(key)}`);
					if (!result.valid) errors.push({
						instanceLocation,
						keyword: "dependencies",
						keywordLocation,
						error: `Instance has "${key}" but does not match dependant schema.`
					}, ...result.errors);
				}
			}
		}
		const thisEvaluated = Object.create(null);
		let stop = false;
		if ($properties !== void 0) {
			const keywordLocation = `${schemaLocation}/properties`;
			for (const key in $properties) {
				if (!(key in instance)) continue;
				const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
				const result = validate(instance[key], $properties[key], draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, `${keywordLocation}/${encodePointer(key)}`);
				if (result.valid) evaluated[key] = thisEvaluated[key] = true;
				else {
					stop = shortCircuit;
					errors.push({
						instanceLocation,
						keyword: "properties",
						keywordLocation,
						error: `Property "${key}" does not match schema.`
					}, ...result.errors);
					if (stop) break;
				}
			}
		}
		if (!stop && $patternProperties !== void 0) {
			const keywordLocation = `${schemaLocation}/patternProperties`;
			for (const pattern in $patternProperties) {
				const regex = new RegExp(pattern, "u");
				const subSchema = $patternProperties[pattern];
				for (const key in instance) {
					if (!regex.test(key)) continue;
					const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
					const result = validate(instance[key], subSchema, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, `${keywordLocation}/${encodePointer(pattern)}`);
					if (result.valid) evaluated[key] = thisEvaluated[key] = true;
					else {
						stop = shortCircuit;
						errors.push({
							instanceLocation,
							keyword: "patternProperties",
							keywordLocation,
							error: `Property "${key}" matches pattern "${pattern}" but does not match associated schema.`
						}, ...result.errors);
					}
				}
			}
		}
		if (!stop && $additionalProperties !== void 0) {
			const keywordLocation = `${schemaLocation}/additionalProperties`;
			for (const key in instance) {
				if (thisEvaluated[key]) continue;
				const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
				const result = validate(instance[key], $additionalProperties, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, keywordLocation);
				if (result.valid) evaluated[key] = true;
				else {
					stop = shortCircuit;
					errors.push({
						instanceLocation,
						keyword: "additionalProperties",
						keywordLocation,
						error: `Property "${key}" does not match additional properties schema.`
					}, ...result.errors);
				}
			}
		} else if (!stop && $unevaluatedProperties !== void 0) {
			const keywordLocation = `${schemaLocation}/unevaluatedProperties`;
			for (const key in instance) if (!evaluated[key]) {
				const subInstancePointer = `${instanceLocation}/${encodePointer(key)}`;
				const result = validate(instance[key], $unevaluatedProperties, draft, lookup, shortCircuit, recursiveAnchor, subInstancePointer, keywordLocation);
				if (result.valid) evaluated[key] = true;
				else errors.push({
					instanceLocation,
					keyword: "unevaluatedProperties",
					keywordLocation,
					error: `Property "${key}" does not match unevaluated properties schema.`
				}, ...result.errors);
			}
		}
	} else if (instanceType === "array") {
		if ($maxItems !== void 0 && instance.length > $maxItems) errors.push({
			instanceLocation,
			keyword: "maxItems",
			keywordLocation: `${schemaLocation}/maxItems`,
			error: `Array has too many items (${instance.length} > ${$maxItems}).`
		});
		if ($minItems !== void 0 && instance.length < $minItems) errors.push({
			instanceLocation,
			keyword: "minItems",
			keywordLocation: `${schemaLocation}/minItems`,
			error: `Array has too few items (${instance.length} < ${$minItems}).`
		});
		const length = instance.length;
		let i = 0;
		let stop = false;
		if ($prefixItems !== void 0) {
			const keywordLocation = `${schemaLocation}/prefixItems`;
			const length2 = Math.min($prefixItems.length, length);
			for (; i < length2; i++) {
				const result = validate(instance[i], $prefixItems[i], draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, `${keywordLocation}/${i}`);
				evaluated[i] = true;
				if (!result.valid) {
					stop = shortCircuit;
					errors.push({
						instanceLocation,
						keyword: "prefixItems",
						keywordLocation,
						error: `Items did not match schema.`
					}, ...result.errors);
					if (stop) break;
				}
			}
		}
		if ($items !== void 0) {
			const keywordLocation = `${schemaLocation}/items`;
			if (Array.isArray($items)) {
				const length2 = Math.min($items.length, length);
				for (; i < length2; i++) {
					const result = validate(instance[i], $items[i], draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, `${keywordLocation}/${i}`);
					evaluated[i] = true;
					if (!result.valid) {
						stop = shortCircuit;
						errors.push({
							instanceLocation,
							keyword: "items",
							keywordLocation,
							error: `Items did not match schema.`
						}, ...result.errors);
						if (stop) break;
					}
				}
			} else for (; i < length; i++) {
				const result = validate(instance[i], $items, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, keywordLocation);
				evaluated[i] = true;
				if (!result.valid) {
					stop = shortCircuit;
					errors.push({
						instanceLocation,
						keyword: "items",
						keywordLocation,
						error: `Items did not match schema.`
					}, ...result.errors);
					if (stop) break;
				}
			}
			if (!stop && $additionalItems !== void 0) {
				const keywordLocation = `${schemaLocation}/additionalItems`;
				for (; i < length; i++) {
					const result = validate(instance[i], $additionalItems, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, keywordLocation);
					evaluated[i] = true;
					if (!result.valid) {
						stop = shortCircuit;
						errors.push({
							instanceLocation,
							keyword: "additionalItems",
							keywordLocation,
							error: `Items did not match additional items schema.`
						}, ...result.errors);
					}
				}
			}
		}
		if ($contains !== void 0) {
			if (length === 0 && $minContains === void 0) errors.push({
				instanceLocation,
				keyword: "contains",
				keywordLocation: `${schemaLocation}/contains`,
				error: `Array is empty. It must contain at least one item matching the schema.`
			});
			else if ($minContains !== void 0 && length < $minContains) errors.push({
				instanceLocation,
				keyword: "minContains",
				keywordLocation: `${schemaLocation}/minContains`,
				error: `Array has less items (${length}) than minContains (${$minContains}).`
			});
			else {
				const keywordLocation = `${schemaLocation}/contains`;
				const errorsLength = errors.length;
				let contained = 0;
				for (let j = 0; j < length; j++) {
					const result = validate(instance[j], $contains, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${j}`, keywordLocation);
					if (result.valid) {
						evaluated[j] = true;
						contained++;
					} else errors.push(...result.errors);
				}
				if (contained >= ($minContains || 0)) errors.length = errorsLength;
				if ($minContains === void 0 && $maxContains === void 0 && contained === 0) errors.splice(errorsLength, 0, {
					instanceLocation,
					keyword: "contains",
					keywordLocation,
					error: `Array does not contain item matching schema.`
				});
				else if ($minContains !== void 0 && contained < $minContains) errors.push({
					instanceLocation,
					keyword: "minContains",
					keywordLocation: `${schemaLocation}/minContains`,
					error: `Array must contain at least ${$minContains} items matching schema. Only ${contained} items were found.`
				});
				else if ($maxContains !== void 0 && contained > $maxContains) errors.push({
					instanceLocation,
					keyword: "maxContains",
					keywordLocation: `${schemaLocation}/maxContains`,
					error: `Array may contain at most ${$maxContains} items matching schema. ${contained} items were found.`
				});
			}
		}
		if (!stop && $unevaluatedItems !== void 0) {
			const keywordLocation = `${schemaLocation}/unevaluatedItems`;
			for (; i < length; i++) {
				if (evaluated[i]) continue;
				const result = validate(instance[i], $unevaluatedItems, draft, lookup, shortCircuit, recursiveAnchor, `${instanceLocation}/${i}`, keywordLocation);
				evaluated[i] = true;
				if (!result.valid) errors.push({
					instanceLocation,
					keyword: "unevaluatedItems",
					keywordLocation,
					error: `Items did not match unevaluated items schema.`
				}, ...result.errors);
			}
		}
		if ($uniqueItems) for (let j = 0; j < length; j++) {
			const a = instance[j];
			const ao = typeof a === "object" && a !== null;
			for (let k = 0; k < length; k++) {
				if (j === k) continue;
				const b = instance[k];
				if (a === b || ao && typeof b === "object" && b !== null && deepCompareStrict(a, b)) {
					errors.push({
						instanceLocation,
						keyword: "uniqueItems",
						keywordLocation: `${schemaLocation}/uniqueItems`,
						error: `Duplicate items at indexes ${j} and ${k}.`
					});
					j = Number.MAX_SAFE_INTEGER;
					k = Number.MAX_SAFE_INTEGER;
				}
			}
		}
	} else if (instanceType === "number") {
		if (draft === "4") {
			if ($minimum !== void 0 && ($exclusiveMinimum === true && instance <= $minimum || instance < $minimum)) errors.push({
				instanceLocation,
				keyword: "minimum",
				keywordLocation: `${schemaLocation}/minimum`,
				error: `${instance} is less than ${$exclusiveMinimum ? "or equal to " : ""} ${$minimum}.`
			});
			if ($maximum !== void 0 && ($exclusiveMaximum === true && instance >= $maximum || instance > $maximum)) errors.push({
				instanceLocation,
				keyword: "maximum",
				keywordLocation: `${schemaLocation}/maximum`,
				error: `${instance} is greater than ${$exclusiveMaximum ? "or equal to " : ""} ${$maximum}.`
			});
		} else {
			if ($minimum !== void 0 && instance < $minimum) errors.push({
				instanceLocation,
				keyword: "minimum",
				keywordLocation: `${schemaLocation}/minimum`,
				error: `${instance} is less than ${$minimum}.`
			});
			if ($maximum !== void 0 && instance > $maximum) errors.push({
				instanceLocation,
				keyword: "maximum",
				keywordLocation: `${schemaLocation}/maximum`,
				error: `${instance} is greater than ${$maximum}.`
			});
			if ($exclusiveMinimum !== void 0 && instance <= $exclusiveMinimum) errors.push({
				instanceLocation,
				keyword: "exclusiveMinimum",
				keywordLocation: `${schemaLocation}/exclusiveMinimum`,
				error: `${instance} is less than ${$exclusiveMinimum}.`
			});
			if ($exclusiveMaximum !== void 0 && instance >= $exclusiveMaximum) errors.push({
				instanceLocation,
				keyword: "exclusiveMaximum",
				keywordLocation: `${schemaLocation}/exclusiveMaximum`,
				error: `${instance} is greater than or equal to ${$exclusiveMaximum}.`
			});
		}
		if ($multipleOf !== void 0) {
			const remainder = instance % $multipleOf;
			if (Math.abs(0 - remainder) >= 1.1920929e-7 && Math.abs($multipleOf - remainder) >= 1.1920929e-7) errors.push({
				instanceLocation,
				keyword: "multipleOf",
				keywordLocation: `${schemaLocation}/multipleOf`,
				error: `${instance} is not a multiple of ${$multipleOf}.`
			});
		}
	} else if (instanceType === "string") {
		const length = $minLength === void 0 && $maxLength === void 0 ? 0 : ucs2length(instance);
		if ($minLength !== void 0 && length < $minLength) errors.push({
			instanceLocation,
			keyword: "minLength",
			keywordLocation: `${schemaLocation}/minLength`,
			error: `String is too short (${length} < ${$minLength}).`
		});
		if ($maxLength !== void 0 && length > $maxLength) errors.push({
			instanceLocation,
			keyword: "maxLength",
			keywordLocation: `${schemaLocation}/maxLength`,
			error: `String is too long (${length} > ${$maxLength}).`
		});
		if ($pattern !== void 0 && !new RegExp($pattern, "u").test(instance)) errors.push({
			instanceLocation,
			keyword: "pattern",
			keywordLocation: `${schemaLocation}/pattern`,
			error: `String does not match pattern.`
		});
		if ($format !== void 0 && format[$format] && !format[$format](instance)) errors.push({
			instanceLocation,
			keyword: "format",
			keywordLocation: `${schemaLocation}/format`,
			error: `String does not match format "${$format}".`
		});
	}
	return {
		valid: errors.length === 0,
		errors
	};
}
// node_modules/@cfworker/json-schema/dist/esm/validator.js
var Validator = class {
	schema;
	draft;
	shortCircuit;
	lookup;
	constructor(schema, draft = "2019-09", shortCircuit = true) {
		this.schema = schema;
		this.draft = draft;
		this.shortCircuit = shortCircuit;
		this.lookup = dereference(schema);
	}
	validate(instance) {
		return validate(instance, this.schema, this.draft, this.lookup, this.shortCircuit);
	}
	addSchema(schema, id) {
		if (id) schema = {
			...schema,
			$id: id
		};
		dereference(schema, this.lookup);
	}
};
// src/HarnessTypes.ts
var DeepSeekHarnessBusy = class extends Error {
	name = "DeepSeekHarnessBusy";
};
var DeepSeekHarnessNotSupported = class extends Error {
	name = "DeepSeekHarnessNotSupported";
};
// src/Harness.ts
const isStandardConverter = (value) => typeof value === "object" && value !== null && "input" in value && typeof value.input === "function";
const standardConverter = (schema) => {
	const standard = schema["~standard"];
	if (typeof standard !== "object" || standard === null || !("jsonSchema" in standard)) return;
	const converter = standard.jsonSchema;
	if (!isStandardConverter(converter)) return;
	if (!("version" in standard) || standard.version !== 1) throw new TypeError("Unsupported Standard JSON Schema version.");
	return converter;
};
const prepareTool = (tool) => {
	const schema = tool.inputSchema;
	const converter = standardConverter(schema);
	const parameters = converter === void 0 ? decodeJsonObject(schema) : decodeJsonObject(converter.input({ target: "draft-07" }));
	return {
		definition: tool,
		parameters,
		validator: new Validator(parameters, converter === void 0 ? void 0 : "7")
	};
};
const isTranscriptMessage = (value) => isJsonObject(value) && typeof value.id === "string" && (value.role === "system" || value.role === "user" || value.role === "assistant") && Array.isArray(value.parts);
const readMessage = (body) => {
	const value = JSON.parse(body);
	if (!isTranscriptMessage(value)) throw new TypeError("A stored DeepSeek harness message is not a transcript message.");
	return value;
};
const rootPrefix = "deepseek-harness:";
const directoryPrefix = "deepseek-harness-directory:";
const namedPrefix = "deepseek-harness-named:";
const rootJobId = "deepseek-turns";
const namedJobPrefix = "deepseek-turns:";
const memberPrefix = directoryPrefix + "member:";
const generationKey = directoryPrefix + "generation";
const sessionPrefix = (id) => id === root ? rootPrefix : namedPrefix + id + ":";
const engineSessionId = (generation) => SessionId("root-" + generation);
const nativeLog = (storage, id, generation) => {
	const engineId = engineSessionId(generation);
	return {
		id: engineId,
		storage: id === root ? storage : scopedDeepSeekStorage(storage, id, engineId)
	};
};
const allocateGeneration = (storage) => {
	const generation = (storage.kv.get(generationKey) ?? 0) - 1;
	storage.kv.put(generationKey, generation);
	return generation;
};
const heartbeatMs = 3e4;
const runtimeCacheLimit = 32;
const watchEventLimit = 512;
const watchTextLimit = 1e6;
const root = "";
const completedTool = (text, isError = false) => ({
	kind: "result",
	text,
	isError
});
function normalize(input) {
	if (typeof input === "string") {
		if (!input.trim()) throw new TypeError("Enter a prompt.");
		return {
			kind: "prompt",
			text: input
		};
	}
	if ("type" in input) {
		if (input.type === "approval") return {
			kind: "approval",
			decision: input
		};
		throw new DeepSeekHarnessNotSupported("This harness accepts approval answers.");
	}
	if (input.parts.some((part) => part.type !== "text")) throw new DeepSeekHarnessNotSupported("This harness accepts text prompts.");
	const text = input.parts.map((part) => part.type === "text" ? part.text : "").join("\n");
	if (!text.trim()) throw new TypeError("Enter a prompt.");
	return {
		kind: "prompt",
		text,
		...input.messageId === void 0 ? {} : { messageId: input.messageId }
	};
}
function resultOf(outcome) {
	switch (outcome.kind) {
		case "finished": return {
			status: "done",
			text: outcome.text,
			usage: outcome.totalUsage
		};
		case "paused": return {
			status: "unanswered",
			reason: "awaiting_approval",
			approvals: outcome.calls,
			usage: outcome.totalUsage
		};
		case "refused": return {
			status: "unanswered",
			reason: "refused",
			text: outcome.text,
			usage: outcome.totalUsage
		};
		case "failed": return {
			status: "unanswered",
			reason: "model_error",
			error: outcome.error,
			usage: outcome.totalUsage
		};
		case "interrupted": return {
			status: "unanswered",
			reason: "interrupted",
			cause: outcome.cause
		};
		case "missing-credentials": return {
			status: "unanswered",
			reason: "no_credentials"
		};
	}
}
var DeepSeekSessionRuntime = class {
	id;
	#services;
	#options;
	#tools;
	#prefix;
	#jobId;
	#onIdle;
	#waiters = /* @__PURE__ */ new Map();
	#watchers = /* @__PURE__ */ new Set();
	#engine;
	#drive;
	#admissions = 0;
	#leases = 0;
	#cancelling = 0;
	#resetting = false;
	constructor(id, services, options, tools, onIdle) {
		this.id = id;
		this.#services = services;
		this.#options = options;
		this.#tools = tools;
		this.#onIdle = onIdle;
		this.#prefix = sessionPrefix(id);
		this.#jobId = id === root ? rootJobId : namedJobPrefix + id;
	}
	get idle() {
		return this.#leases === 0 && this.#drive === void 0 && this.#watchers.size === 0;
	}
	async use(run) {
		this.#leases++;
		try {
			return await run(this);
		} finally {
			this.#releaseLease();
		}
	}
	#releaseLease() {
		this.#leases--;
		if (this.id !== root && this.idle) this.#onIdle();
	}
	get #lifecycle() {
		return this.#services();
	}
	async #ready() {
		await this.#lifecycle.ready();
		if (this.id !== root && this.#storage.kv.get(memberPrefix + this.id) === void 0) throw new DeepSeekHarnessNotSupported("Unknown DeepSeek session.");
	}
	#key(key) {
		return this.#prefix + key;
	}
	get #storage() {
		return this.#lifecycle.storage;
	}
	get #kv() {
		return this.#storage.kv;
	}
	#operation(id) {
		return this.#kv.get(this.#key("op:" + id));
	}
	#parked() {
		return this.#kv.get(this.#key("parked"));
	}
	#state() {
		return this.#kv.get(this.#key("session")) ?? { generation: 0 };
	}
	#pending() {
		return (this.#kv.get(this.#key("pending")) ?? []).flatMap((id) => {
			const op = this.#operation(id);
			return op === void 0 || op.result !== void 0 ? [] : [op];
		});
	}
	#decisionKey(approvalId) {
		return `${this.#prefix}approval:${approvalId}`;
	}
	onStart() {
		this.#storage.sql.exec(`CREATE TABLE IF NOT EXISTS deepseek_harness_messages (
        sequence INTEGER PRIMARY KEY, generation INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
        UNIQUE(generation, id)
      )`);
	}
	async #wake() {
		await this.#lifecycle.jobs.push({
			id: this.#jobId,
			fn: "drive",
			time: Date.now(),
			singleflight: true,
			recoveryLoop: true
		});
	}
	async submit(input, options = {}) {
		await this.#ready();
		if (options.whenBusy === "steer") throw new DeepSeekHarnessNotSupported("Submit a follow-up instead of steering.");
		const id = options.operationId ?? crypto.randomUUID();
		if (!id || id.length > 512) throw new TypeError("Enter an operation ID of at most 512 characters.");
		if (this.#kv.get(this.#key("seen:" + id)) !== void 0) return {
			operationId: id,
			session: this.id,
			accepted: false
		};
		const normalized = normalize(input);
		const checkAdmission = () => {
			if (this.#resetting || normalized.kind === "prompt" && this.#options.busy === "reject" && (this.#drive !== void 0 || this.#parked() !== void 0 || this.#pending().length > 0)) throw new DeepSeekHarnessBusy("The session has unfinished work.");
			if (normalized.kind === "prompt") {
				const messageId = normalized.messageId ?? id;
				if (this.#messageRole(messageId) !== void 0 || this.#pending().some(({ input, id }) => input.kind === "prompt" && (input.messageId ?? id) === messageId)) throw new TypeError("A transcript message already uses this ID.");
			}
		};
		checkAdmission();
		this.#admissions++;
		let accepted;
		try {
			await this.#wake();
			accepted = this.#storage.transactionSync(() => {
				if (this.#kv.get(this.#key("seen:" + id)) !== void 0) return false;
				checkAdmission();
				this.#kv.put(this.#key("seen:" + id), true);
				this.#kv.put(this.#key("op:" + id), {
					id,
					input: normalized,
					status: "queued"
				});
				this.#kv.put(this.#key("pending"), [...this.#kv.get(this.#key("pending")) ?? [], id]);
				return true;
			});
		} finally {
			this.#admissions--;
		}
		if (accepted) {
			this.#emit({
				type: "operation",
				status: {
					operationId: id,
					status: "queued"
				}
			});
			await this.#wake();
		}
		return {
			operationId: id,
			session: this.id,
			accepted
		};
	}
	async wait(id, signal) {
		await this.#ready();
		signal?.throwIfAborted();
		const op = this.#operation(id);
		if (op === void 0) return {
			operationId: id,
			session: this.id,
			status: "unanswered",
			reason: "not_found"
		};
		if (op.result !== void 0) return op.result;
		const { promise, resolve, reject } = Promise.withResolvers();
		const waiters = this.#waiters.get(id) ?? /* @__PURE__ */ new Set();
		waiters.add(resolve);
		this.#waiters.set(id, waiters);
		const abort = () => reject(signal?.reason);
		signal?.addEventListener("abort", abort, { once: true });
		try {
			return await promise;
		} finally {
			signal?.removeEventListener("abort", abort);
			waiters.delete(resolve);
			if (waiters.size === 0) this.#waiters.delete(id);
		}
	}
	async prompt(input, options) {
		return this.wait((await this.submit(input, options)).operationId);
	}
	async pending() {
		await this.#ready();
		return this.#pending().map(({ id, status }) => ({
			operationId: id,
			status
		}));
	}
	async pendingApprovals() {
		await this.#ready();
		return this.#parked()?.approvals ?? [];
	}
	async busy() {
		await this.#ready();
		return this.#parked() !== void 0 || this.#pending().length > 0;
	}
	#next() {
		const ops = this.#pending();
		return ops.find((op) => op.status === "placed") ?? (this.#parked() === void 0 ? ops[0] : ops.find((op) => op.input.kind === "approval"));
	}
	onJob({ job }) {
		if (job.fn !== "drive") return;
		if (this.#drive !== void 0 || this.#resetting || this.#cancelling > 0) return { rescheduleAt: Date.now() + heartbeatMs };
		const op = this.#next();
		if (op === void 0) {
			if (this.#admissions > 0) return { rescheduleAt: Date.now() + heartbeatMs };
			return;
		}
		const drive = {
			id: op.id,
			generation: this.#state().generation,
			controller: new AbortController()
		};
		this.#drive = drive;
		this.#leases++;
		let memoryReset = false;
		const advanced = this.#advance(op, drive).catch(async (error) => {
			if (isDurableObjectMemoryLimitReset(error)) {
				memoryReset = true;
				throw error;
			}
			const engineId = drive.engineId;
			if (engineId !== void 0) await this.#engine?.then((engine) => engine.cancel(engineId)).catch(() => {});
			if (drive.generation === this.#state().generation) this.#interrupt(op.id, engineId, drive.controller.signal.aborted ? "aborted" : "restarted");
		});
		const tracked = (async () => {
			try {
				await advanced;
			} finally {
				this.#drive = void 0;
				try {
					if (!memoryReset) {
						if (this.#next() !== void 0 || this.#admissions > 0) await this.#wake();
						else await this.#lifecycle.jobs.cancel(this.#jobId);
					}
				} finally {
					this.#releaseLease();
				}
			}
		})();
		this.#lifecycle.trackAlarmWork(tracked);
		return { rescheduleAt: Date.now() + heartbeatMs };
	}
	onJobError({ job }) {
		if (job.fn === "drive") return { rescheduleAt: Date.now() + heartbeatMs };
	}
	onMemoryLimit(context) {
		if (!context.sealed || context.executing?.id !== this.#jobId && !context.purgedRecoveryLoopJobs?.some((job) => job.id === this.#jobId)) return;
		this.#drive?.controller.abort("DeepSeek stopped work after the isolate reached its memory limit.");
		this.#lifecycle.events.emit("deepseek:memory-recovery-sealed", { sessionId: this.id });
		for (const op of this.#pending()) this.#interrupt(op.id, op.placed?.turn.operationId, "restarted");
	}
	#messageRole(id) {
		return this.#storage.sql.exec("SELECT json_extract(body, '$.role') AS role FROM deepseek_harness_messages WHERE generation = ? AND id = ?", this.#state().generation, id).toArray()[0]?.role;
	}
	#newMessageId() {
		const id = crypto.randomUUID();
		if (this.#messageRole(id) !== void 0) throw new Error("Could not allocate a transcript message ID.");
		return id;
	}
	#assistantMessageId(id) {
		if (this.#messageRole(id) !== "user") return id;
		const key = `${this.#prefix}assistant-message:${id}`;
		const saved = this.#kv.get(key);
		if (saved !== void 0) return saved;
		const replacement = this.#newMessageId();
		this.#kv.put(key, replacement);
		return replacement;
	}
	#saveMessage(message) {
		this.#storage.sql.exec(`INSERT INTO deepseek_harness_messages(generation, id, body) VALUES (?, ?, ?)
       ON CONFLICT(generation, id) DO UPDATE SET body = excluded.body`, this.#state().generation, message.id, JSON.stringify(message));
	}
	#approvalMessage(call, decision) {
		return {
			id: this.#assistantMessageId(`approval:${call.approvalId}`),
			role: "assistant",
			parts: [{
				type: "tool",
				toolCallId: call.toolCallId,
				toolName: call.toolName,
				input: call.input,
				state: decision === void 0 ? "approval-requested" : "approval-responded",
				approval: decision === void 0 ? { id: call.approvalId } : {
					id: call.approvalId,
					approved: decision.approved,
					...decision.reason === void 0 ? {} : { reason: decision.reason }
				}
			}]
		};
	}
	#place(op) {
		if (op.placed !== void 0) return op.placed;
		const { input } = op;
		if (input.kind === "approval") {
			const parked = this.#parked();
			const call = parked?.approvals.find((approval) => approval.approvalId === input.decision.approvalId);
			if (parked === void 0 || call === void 0) {
				this.#complete(op.id, {
					status: "unanswered",
					reason: "no_pending_approval"
				});
				return;
			}
			const remaining = parked.approvals.filter((call) => call.approvalId !== input.decision.approvalId);
			const placement = {
				turn: parked.turn,
				inputId: parked.inputId,
				resumeFrom: parked.resumeFrom
			};
			const message = this.#approvalMessage(call, input.decision);
			const saveDecision = () => {
				this.#kv.put(this.#decisionKey(input.decision.approvalId), input.decision);
				this.#saveMessage(message);
			};
			if (remaining.length > 0) this.#complete(op.id, {
				status: "unanswered",
				reason: "awaiting_approval",
				approvals: remaining
			}, () => {
				saveDecision();
				this.#kv.put(this.#key("parked"), {
					...parked,
					approvals: remaining
				});
			});
			else this.#storage.transactionSync(() => {
				saveDecision();
				this.#kv.put(this.#key("op:" + op.id), {
					...op,
					status: "placed",
					placed: placement
				});
			});
			this.#emit({
				type: "message",
				message
			});
			if (remaining.length === 0) return placement;
			return;
		}
		const { generation, handoff, route } = this.#state();
		const provider = this.#options.provider ?? "deepseek";
		const model = this.#options.model;
		if (route !== void 0 && (route.provider !== provider || route.model !== model)) {
			this.#complete(op.id, {
				status: "unanswered",
				reason: "reset_required"
			});
			return;
		}
		const placement = {
			inputId: op.id,
			turn: {
				operationId: (this.id === root ? "" : this.id + ":") + generation + ":" + op.id,
				text: input.text,
				provider,
				modelId: model,
				system: this.#options.system ?? null,
				unpublishedOperationIds: this.#kv.get(this.#key("unpublished")) ?? [],
				...handoff === void 0 ? {} : { systemContext: handoff }
			}
		};
		const requestedId = input.messageId ?? op.id;
		const message = {
			id: this.#messageRole(requestedId) === void 0 ? requestedId : this.#newMessageId(),
			role: "user",
			parts: [{
				type: "text",
				text: input.text
			}]
		};
		this.#storage.transactionSync(() => {
			this.#kv.put(this.#key("op:" + op.id), {
				...op,
				status: "placed",
				placed: placement
			});
			this.#kv.put(this.#key("session"), {
				generation,
				route: {
					provider,
					model
				}
			});
			this.#saveMessage(message);
		});
		this.#emit({
			type: "message",
			message
		});
		return placement;
	}
	async #advance(op, drive) {
		const placement = this.#place(op);
		if (placement === void 0) return;
		const { turn, resumeFrom } = placement;
		drive.engineId = turn.operationId;
		this.#emit({
			type: "operation",
			status: {
				operationId: op.id,
				status: "placed"
			}
		});
		const engine = await this.#open(turn);
		if (drive.controller.signal.aborted) return;
		drive.previews = [];
		this.#emit({
			type: "run-start",
			operations: [op.id]
		});
		const deadline = AbortSignal.timeout(this.#options.turnTimeoutMs ?? 12e4);
		const signal = AbortSignal.any([drive.controller.signal, deadline]);
		const stop = () => {
			engine.cancel(turn.operationId).catch(() => {});
		};
		signal.addEventListener("abort", stop, { once: true });
		try {
			let outcome = await engine.settle(turn, signal);
			const canResume = outcome?.kind === "paused" && resumeFrom !== void 0 && outcome.calls.every(({ approvalId }) => resumeFrom.includes(approvalId));
			if (outcome === null || canResume) {
				if (outcome !== null) this.#lifecycle.events.emit("deepseek:resume", { operationId: turn.operationId });
				await engine.submit(turn, signal);
				outcome = await engine.settle(turn, signal);
			}
			this.#endPreviews(drive);
			if (drive.generation !== this.#state().generation || this.#operation(op.id)?.result !== void 0) return;
			if (outcome === null) throw new Error("The DeepSeek operation has no outcome.");
			if (outcome.kind === "missing-credentials" && resumeFrom !== void 0) await engine.cancel(turn.operationId);
			this.#complete(op.id, resultOf(outcome), () => {
				const messages = [];
				if (outcome.kind === "paused") {
					this.#kv.put(this.#key("parked"), {
						...placement,
						resumeFrom: outcome.calls.map(({ approvalId }) => approvalId),
						approvals: outcome.calls
					});
					messages.push(...outcome.calls.map((call) => this.#approvalMessage(call)));
				} else {
					if (this.#parked()?.turn.operationId === turn.operationId) this.#kv.delete(this.#key("parked"));
					if (outcome.kind === "failed" || outcome.kind === "interrupted" || outcome.kind === "missing-credentials") this.#exclude(turn.operationId);
					if (outcome.kind === "finished" || outcome.kind === "refused") {
						this.#kv.delete(this.#key("unpublished"));
						messages.push({
							id: this.#assistantMessageId(`reply:${turn.operationId}`),
							role: "assistant",
							parts: [{
								type: "text",
								text: outcome.text
							}]
						});
					}
				}
				for (const message of messages) this.#saveMessage(message);
				return messages;
			});
		} catch (error) {
			if (!signal.aborted || isDurableObjectMemoryLimitReset(error)) throw error;
			this.#endPreviews(drive);
			if (drive.generation === this.#state().generation) this.#interrupt(op.id, turn.operationId, "aborted");
		} finally {
			signal.removeEventListener("abort", stop);
			this.#endPreviews(drive);
			this.#emit({
				type: "run-end",
				operations: [op.id]
			});
		}
	}
	#exclude(engineId) {
		const ids = this.#kv.get(this.#key("unpublished")) ?? [];
		if (!ids.includes(engineId)) this.#kv.put(this.#key("unpublished"), [...ids, engineId]);
	}
	#interrupt(id, engineId, cause) {
		this.#complete(id, {
			status: "unanswered",
			reason: "interrupted",
			cause
		}, () => {
			if (engineId === void 0) return;
			this.#exclude(engineId);
			if (this.#parked()?.turn.operationId === engineId) this.#kv.delete(this.#key("parked"));
		});
	}
	#writeResult(op, result) {
		const { id } = op;
		const completed = {
			...result,
			operationId: id,
			session: this.id
		};
		this.#kv.put(this.#key("op:" + id), {
			...op,
			result: completed
		});
		this.#kv.put(this.#key("pending"), (this.#kv.get(this.#key("pending")) ?? []).filter((pending) => pending !== id));
		const settled = [...this.#kv.get(this.#key("settled")) ?? [], id];
		const obsolete = settled.length > 1e3 ? settled.shift() : void 0;
		if (obsolete !== void 0) this.#kv.delete(this.#key("op:" + obsolete));
		this.#kv.put(this.#key("settled"), settled);
		return completed;
	}
	#publishResult(completed) {
		for (const resolve of this.#waiters.get(completed.operationId) ?? []) resolve(completed);
		this.#emit({
			type: "operation",
			status: completed
		});
	}
	#complete(id, result, update) {
		const op = this.#operation(id);
		if (op === void 0 || op.result !== void 0) return;
		const { completed, messages } = this.#storage.transactionSync(() => {
			const messages = update?.();
			return {
				completed: this.#writeResult(op, result),
				messages
			};
		});
		for (const message of messages ?? []) this.#emit({
			type: "message",
			message
		});
		this.#publishResult(completed);
	}
	#open(first) {
		const options = this.#options;
		const open = (apiKey) => openDeepSeekSession({
			storage: this.#storage,
			sessionId: engineSessionId(this.#state().generation),
			...this.id === root ? {} : { operationNamespace: this.id },
			first,
			apiKey,
			baseUrl: options.baseUrl ?? null,
			recoveryAlarm: false,
			startPreview: (operationId) => this.#startPreview(operationId),
			...options.reasoningEffort === void 0 ? {} : { reasoningEffort: options.reasoningEffort },
			...options.maxTokens === void 0 ? {} : { maxTokens: options.maxTokens },
			...options.fetchUpstream === void 0 ? {} : { fetchUpstream: options.fetchUpstream },
			tools: {
				list: async () => Array.from(this.#tools, ([name, { definition: tool, parameters }]) => ({
					name,
					description: tool.description,
					parameters,
					...tool.parallel === true && (tool.needsApproval === void 0 || tool.needsApproval === false) ? { parallel: true } : {}
				})),
				call: (turn, call, signal, { sequence }) => this.#tool(turn, call, sequence, signal)
			}
		});
		if (first.provider !== (options.provider ?? "deepseek")) return open(null);
		this.#engine ??= open(options.apiKey?.trim() ? options.apiKey : null).catch((error) => {
			this.#engine = void 0;
			throw error;
		});
		return this.#engine;
	}
	async #tool(turn, call, sequence, signal) {
		const approvalId = `${turn.operationId}/${sequence}`;
		const key = `${this.#prefix}tool:${approvalId}`;
		const receipt = this.#kv.get(key);
		if (receipt?.result !== void 0) return receipt.result;
		const prepared = this.#tools.get(call.name);
		if (receipt !== void 0 && (receipt.replaySafe !== true || prepared?.definition.replay !== "safe" || receipt.attempts >= 3)) {
			this.#lifecycle.events.emit("deepseek:tool-replay-prevented", { approvalId });
			return completedTool("The tool was interrupted and may have run.", true);
		}
		if (prepared === void 0) return completedTool("Unknown tool.", true);
		if (!prepared.validator.validate(call.arguments).valid) return completedTool("Invalid tool input.", true);
		const tool = prepared.definition;
		const decision = this.#kv.get(this.#decisionKey(approvalId));
		const needs = tool.needsApproval;
		if ((typeof needs === "function" ? await this.#lifecycle.runInHostContext(() => needs(call.arguments)) : needs) === true && decision === void 0) return {
			kind: "paused",
			action: {
				approvalId,
				toolCallId: call.id,
				toolName: call.name,
				input: call.arguments
			}
		};
		if (decision?.approved === false) return completedTool(decision.reason ? `The user denied this call: ${decision.reason}` : "The user denied this call.", true);
		const drive = this.#drive;
		if (drive?.engineId !== turn.operationId || drive.generation !== this.#state().generation) throw new Error("No DeepSeek operation owns this tool.");
		const ownedSignal = AbortSignal.any([drive.controller.signal, signal]);
		ownedSignal.throwIfAborted();
		const attempts = (receipt?.attempts ?? 0) + 1;
		const replaySafe = tool.replay === "safe";
		this.#kv.put(key, {
			attempts,
			replaySafe
		});
		await this.#storage.sync();
		ownedSignal.throwIfAborted();
		let result;
		try {
			const output = await this.#lifecycle.runInHostContext(() => tool.execute(call.arguments, {
				toolCallId: call.id,
				signal: ownedSignal,
				...this.id === root ? {} : {
					sessionId: this.id,
					invocationId: approvalId
				}
			}));
			result = completedTool(typeof output === "string" ? output : JSON.stringify(output) ?? "");
		} catch (error) {
			if (isDurableObjectMemoryLimitReset(error)) throw error;
			result = completedTool("The tool failed.", true);
		}
		this.#kv.put(key, {
			attempts,
			replaySafe,
			result
		});
		await this.#storage.sync();
		return result;
	}
	async abort(operationId) {
		await this.#ready();
		const parked = this.#parked();
		const pending = this.#pending();
		const drive = this.#drive;
		const target = pending.find((op) => op.id === operationId);
		const cancelParked = parked !== void 0 && (operationId === void 0 || parked.inputId === operationId || target?.placed?.turn.operationId === parked.turn.operationId);
		const targets = pending.filter((op) => operationId === void 0 || op.id === operationId || cancelParked && parked !== void 0 && op.input.kind === "approval" && parked.resumeFrom.includes(op.input.decision.approvalId));
		if (targets.length === 0 && !cancelParked) return false;
		this.#cancelling++;
		try {
			const turns = /* @__PURE__ */ new Map();
			const results = this.#storage.transactionSync(() => {
				const completed = targets.map((op) => {
					const turn = op.placed?.turn;
					if (turn === void 0) return this.#writeResult(op, {
						status: "unanswered",
						reason: "aborted"
					});
					turns.set(turn.operationId, turn);
					this.#exclude(turn.operationId);
					return this.#writeResult(op, {
						status: "unanswered",
						reason: "interrupted",
						cause: "aborted"
					});
				});
				if (cancelParked && parked !== void 0) {
					turns.set(parked.turn.operationId, parked.turn);
					this.#kv.delete(this.#key("parked"));
					this.#exclude(parked.turn.operationId);
					const result = {
						operationId: parked.inputId,
						session: this.id,
						status: "unanswered",
						reason: "interrupted",
						cause: "cancelled"
					};
					const op = this.#operation(parked.inputId);
					if (op !== void 0) this.#kv.put(this.#key("op:" + parked.inputId), {
						...op,
						result
					});
					completed.push(result);
				}
				return completed;
			});
			if (drive !== void 0 && targets.some((op) => op.id === drive.id)) {
				drive.controller.abort();
				this.#endPreviews(drive);
			}
			for (const result of results) this.#publishResult(result);
			for (const turn of turns.values()) await this.#open(turn).then((engine) => engine.cancel(turn.operationId)).catch(() => {});
		} finally {
			this.#cancelling--;
			if (this.#next() !== void 0) await this.#wake();
		}
		return true;
	}
	async reset(handoff) {
		await this.#ready();
		if (this.#resetting) throw new DeepSeekHarnessBusy("The session is resetting.");
		this.#resetting = true;
		try {
			await this.abort();
			this.#storage.transactionSync(() => {
				this.#kv.put(this.#key("session"), {
					generation: this.id === root ? this.#state().generation + 1 : allocateGeneration(this.#storage),
					handoff
				});
				this.#kv.delete(this.#key("unpublished"));
			});
			this.#engine = void 0;
			this.#emit({ type: "reset" });
		} finally {
			this.#resetting = false;
		}
	}
	forkInto(child, generation) {
		const parentState = this.#state();
		const parentGeneration = parentState.generation;
		const unpublished = new Set(this.#kv.get(this.#key("unpublished")) ?? []);
		const parked = this.#parked();
		if (parked !== void 0) unpublished.add(parked.turn.operationId);
		for (const pending of this.#pending()) if (pending.placed !== void 0) unpublished.add(pending.placed.turn.operationId);
		forkSessionLog(nativeLog(this.#storage, this.id, parentGeneration), nativeLog(this.#storage, child, generation), unpublished);
		let turn = [];
		for (const { body } of this.#messageRows(parentGeneration)) {
			const message = readMessage(body);
			if (message.role === "user") turn = [];
			turn.push({
				message,
				body
			});
			if (message.role === "assistant" && message.parts.some((part) => part.type === "text")) {
				for (const entry of turn) this.#storage.sql.exec("INSERT INTO deepseek_harness_messages(generation, id, body) VALUES (?, ?, ?)", generation, entry.message.id, entry.body);
				turn = [];
			}
		}
		return {
			...parentState,
			generation
		};
	}
	#messageRows(generation) {
		return this.#storage.sql.exec("SELECT body FROM deepseek_harness_messages WHERE generation = ? ORDER BY sequence", generation).toArray();
	}
	#closePreview(drive) {
		const preview = drive.previews?.at(-1);
		if (preview === void 0 || preview.closed) return;
		preview.closed = true;
		this.#emit({
			type: "chunk",
			chunk: {
				type: "text-end",
				id: preview.id
			}
		});
	}
	#endPreviews(drive) {
		this.#closePreview(drive);
		delete drive.previews;
	}
	#startPreview(operationId) {
		const drive = this.#drive;
		const previews = drive?.previews;
		if (drive?.engineId !== operationId || previews === void 0 || drive.controller.signal.aborted) return;
		this.#closePreview(drive);
		const preview = {
			id: String(previews.length),
			text: "",
			closed: false
		};
		return {
			text: (_part, delta) => {
				if (drive.previews !== previews || drive.controller.signal.aborted || preview.closed || !delta) return;
				if (!preview.text) {
					previews.push(preview);
					this.#emit({
						type: "chunk",
						chunk: {
							type: "text-start",
							id: preview.id
						}
					});
				}
				preview.text += delta;
				this.#emit({
					type: "chunk",
					chunk: {
						type: "text-delta",
						id: preview.id,
						delta
					}
				});
			},
			thinking: () => {}
		};
	}
	#emit(event) {
		for (const watcher of this.#watchers) watcher(event);
	}
	async watch() {
		await this.#ready();
		const closed = Promise.withResolvers();
		const queued = [];
		let listener;
		let draining = false;
		let stopped = false;
		let queuedText = 0;
		const stop = async () => {
			stopped = true;
			listener = void 0;
			queued.length = 0;
			queuedText = 0;
			this.#watchers.delete(receive);
			if (this.id !== root && this.idle) this.#onIdle();
			closed.resolve();
		};
		const send = async () => {
			if (draining || stopped) return;
			draining = true;
			try {
				await Promise.resolve();
				while (!stopped && listener !== void 0 && queued.length > 0) {
					const batch = queued.splice(0);
					queuedText = 0;
					await listener(batch);
				}
			} catch {
				await stop();
			} finally {
				draining = false;
			}
		};
		const receive = (event) => {
			if (event.type === "chunk" && event.chunk.type === "text-delta") queuedText += event.chunk.delta.length;
			if (queued.length >= watchEventLimit || queuedText > watchTextLimit) {
				stop();
				return;
			}
			queued.push(event);
			if (listener !== void 0) send();
		};
		this.#watchers.add(receive);
		const run = this.#drive;
		const partial = run?.previews?.flatMap(({ id, text, closed }) => [
			{
				type: "text-start",
				id
			},
			{
				type: "text-delta",
				id,
				delta: text
			},
			...closed ? [{
				type: "text-end",
				id
			}] : []
		]);
		return {
			state: {
				messages: this.#messageRows(this.#state().generation).map(({ body }) => readMessage(body)),
				pending: this.#pending().map(({ id, status }) => ({
					operationId: id,
					status
				})),
				...run === void 0 || partial === void 0 ? {} : { run: {
					operations: [run.id],
					...partial.length > 0 ? { partial } : {}
				} }
			},
			start(next) {
				if (stopped) return;
				listener = next;
				send();
			},
			stop,
			closed: closed.promise
		};
	}
};
/** One Lifecycle capability hosts the default and named sessions in this Durable Object. */
var DeepSeekHarness = class extends LifecycleCapability {
	id = root;
	#options;
	#tools;
	#sessions = /* @__PURE__ */ new Map();
	#root;
	constructor(options) {
		super("deepseek-harness");
		this.#options = options;
		this.#tools = new Map(Object.entries(options.tools ?? {}).map(([name, tool]) => [name, prepareTool(tool)]));
		this.#root = this.#runtime(root);
	}
	#trimIdleRuntimes(limit = runtimeCacheLimit) {
		for (const [id, runtime] of this.#sessions) {
			if (this.#sessions.size <= limit) break;
			if (id !== root && runtime.idle) this.#sessions.delete(id);
		}
	}
	#runtime(id) {
		let runtime = this.#sessions.get(id);
		if (runtime === void 0) {
			this.#trimIdleRuntimes(31);
			runtime = new DeepSeekSessionRuntime(id, () => this.lifecycle, this.#options, this.#tools, () => this.#trimIdleRuntimes());
		} else this.#sessions.delete(id);
		this.#sessions.set(id, runtime);
		return runtime;
	}
	async #withRuntime(id, run) {
		await this.lifecycle.ready();
		if (this.#storage.kv.get(memberPrefix + id) === void 0) throw new DeepSeekHarnessNotSupported("Unknown DeepSeek session.");
		return this.#runtime(id).use(run);
	}
	get #storage() {
		return this.lifecycle.storage;
	}
	#registerSession(parent) {
		const id = crypto.randomUUID();
		this.#storage.transactionSync(() => {
			const generation = allocateGeneration(this.#storage);
			this.#storage.kv.put(memberPrefix + id, parent === void 0 ? {} : { parent: parent.id });
			const state = parent?.forkInto(id, generation) ?? { generation };
			this.#storage.kv.put(sessionPrefix(id) + "session", state);
		});
		return this.session(id);
	}
	sessions = {
		create: async () => {
			await this.lifecycle.ready();
			return this.#registerSession();
		},
		fork: async (from) => {
			await this.lifecycle.ready();
			if (from !== root && this.#storage.kv.get(memberPrefix + from) === void 0) throw new DeepSeekHarnessNotSupported("Unknown DeepSeek session.");
			return this.#registerSession(this.#runtime(from));
		},
		list: async () => {
			await this.lifecycle.ready();
			const members = await this.#storage.list({ prefix: memberPrefix });
			return [{
				id: root,
				parent: void 0
			}, ...Array.from(members, ([key, entry]) => ({
				id: key.slice(34),
				parent: entry.parent
			}))].map(({ id, parent }) => {
				const prefix = sessionPrefix(id);
				return {
					id,
					busy: this.#storage.kv.get(prefix + "parked") !== void 0 || (this.#storage.kv.get(prefix + "pending")?.length ?? 0) > 0,
					...parent === void 0 ? {} : { parent }
				};
			});
		}
	};
	session(id = root) {
		if (id === root) return this;
		return {
			id,
			submit: (input, options) => this.#withRuntime(id, (runtime) => runtime.submit(input, options)),
			wait: (operationId, signal) => this.#withRuntime(id, (runtime) => runtime.wait(operationId, signal)),
			abort: (operationId) => this.#withRuntime(id, (runtime) => runtime.abort(operationId)),
			reset: (handoff) => this.#withRuntime(id, (runtime) => runtime.reset(handoff)),
			watch: () => this.#withRuntime(id, (runtime) => runtime.watch()),
			pendingApprovals: () => this.#withRuntime(id, (runtime) => runtime.pendingApprovals())
		};
	}
	onStart() {
		this.#root.onStart();
	}
	#jobSession(id) {
		if (id === rootJobId) return this.#root;
		if (!id.startsWith(namedJobPrefix)) return;
		const session = id.slice(15);
		if (this.#storage.kv.get(memberPrefix + session) !== void 0) return this.#runtime(session);
	}
	onJob(context) {
		return this.#jobSession(context.job.id)?.onJob(context);
	}
	onJobError(context) {
		return this.#jobSession(context.job.id)?.onJobError(context);
	}
	onMemoryLimit(context) {
		if (!context.sealed) return;
		const affected = new Set(context.purgedRecoveryLoopJobs?.map((job) => job.id));
		if (context.executing !== void 0) affected.add(context.executing.id);
		for (const job of affected) this.#jobSession(job)?.onMemoryLimit(context);
	}
	submit(input, options) {
		return this.#root.submit(input, options);
	}
	wait(operationId, signal) {
		return this.#root.wait(operationId, signal);
	}
	prompt(input, options) {
		return this.#root.prompt(input, options);
	}
	pending() {
		return this.#root.pending();
	}
	pendingApprovals() {
		return this.#root.pendingApprovals();
	}
	busy() {
		return this.#root.busy();
	}
	abort(operationId) {
		return this.#root.abort(operationId);
	}
	reset(handoff) {
		return this.#root.reset(handoff);
	}
	watch() {
		return this.#root.watch();
	}
};
export { DeepSeekBusy, DeepSeekHarness, DeepSeekHarnessBusy, DeepSeekHarnessNotSupported, DeepSeekImageAdmissionError, openDeepSeekSession };
