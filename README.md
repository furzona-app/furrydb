# FurryDB

FurryDB is an object-oriented wrapper around **AceBase** using schemas. **This package is incomplete and may contain bugs or behave unexpectedly. Use at your own risk (though, feel free to create an issue if something seems off).**

## Features

- Completely local *(server support might get added in the future)*
- Loose schemas (see "Usage" > "2. Schemas")
- Collections
- Query objects

## To-Do

Here's a list of things that are done or have to be done (high-to-low priority):

| Status | Feature              | Description                                                                                         |
| ------ | -------------------- | --------------------------------------------------------------------------------------------------- |
| ✅      | Reading objects      | Read objects from the database.                                                                     |
| ✅      | Reading collections  | Read objects from collections.                                                                      |
| ✅      | Creating objects     | Creating objects on a collection.                                                                   |
| ✅      | Updating objects     | Updating an object's fields.                                                                        |
| ✅      | Querying objects     | Querying an object (optionally using filters).                                                      |
| ❌      | Deleting objects     | Deleting an object.                                                                                 |
| ❌      | Clearing collections | Deleting all objects inside a collection, clearing it.                                              |
| ✅      | Creating indexes     | Creating indexes on paths.                                                                          |
| ❌      | Defining indexes     | Defining indexes through schemas.                                                                   |
| ❌      | Getting AceBase      | Be able to get the underlying AceBase instance.                                                     |
| ❌      | Get certain fields   | Only fetch supplied fields. Already implemented for `_sync` but not used anywhere.                  |
| ❌      | Custom IDs           | Allow passing a custom ID generator function to override the AceBase IDs.                           |
| ❌      | Error messages       | Catch user mistakes and throw helpful errors.                                                       |
| ❌      | Types                | JSDoc or TypeScript.                                                                                |
| ❌      | Server support       | Add support for AceBase server (this might not be done unless someone else looks into it).          |

... and more to come.

## Usage

### 1. Construction

Creating a new FurryDB is easy. All you have to do is supply a database name, as well as a folder to host the database in:

```js
const { FurryDB } = require("furrydb");
const schemas = require("./schemas.json"); // see "2. Schemas"

// create database "my-database" in directory "databases"
const db = new FurryDB("my-database", path.resolve(__dirname, "databases"), schemas);
```

### 2. Schemas

FurryDB is reliant on loose schemas in order to work correctly. These schemas are a little different from regular schemas.

FurryDB's schemas record the field name and field type, though the field type is either `null` (any type),
a string containing a defined class name (another schema class),
or a string containing `Collection<...>` where `...` is a defined class name.

The structure of a schema is:
```jsonc
{
  "className": "MyObjectClass",
  "fields": {
    "normalField": null,
    "objectField": "MyOtherObjectClass",
    "collectionField": "Collection<MyLastObjectClass>",
    // ...
  }
}
```

When instantiating `new FurryDB(...)`, you should pass in an array of these schemas. You cannot reference classes that
are not defined as a schema, and changing the schemas after initialization is not recommended (and has not been tested,
though you're free to test it out and report the results).

There is only one required schema, which is the root schema (`"_root"`). Without this schema, FurryDB will not work correctly.

Here's an example:
```jsonc
[
  {
    "className": "_root",
    "fields": {
      "users": "Collection<User>" // Collection of `User`s
    }
  },
  {
    "className": "User",
    "fields": {
      "email": null, // `string`
      "passwordHash": null, // `string`
      "username": null, // `string`
      "birthdate": null, // `Date`
      "statistics": "Statistics", // `Statistics`
      "sessions": "Collection<Session>" // Collection of `Session`s
    }
  },
  {
    "className": "Session",
    "fields": {
      "token": null // `string`
    }
  },
  {
    "className": "Statistics",
    "fields": {
      "postsMade": null, // `number`
      "streakDays": null // `number`
    }
  }
]
```

As you can see from the example, the fields that are defined as `null` can have any type.

It is important to note that all database objects have three additional fields:
- `_id`: A string containing the object's ID, or `null`. It's only `null` if it is not part of a collection (so an object inside another object).
- `_createdAt`: A number representing the epoch timestamp when the object was created.
- `_updatedAt`: A number representing the epoch timestamp when the object was last saved.

All these additional fields can be overwritten (including `_updatedAt`, which will skip setting itself when it is overwritten),
however, it will likely create confusion and/or bugs. For example, `_id` can be overwritten, but it will not actually change the object's internal ID,
causing the object to have two IDs.

> [!IMPORTANT]  
> You will probably want to avoid setting a field to a regular JavaScript object and instead use a class.
> 
> Example where `anObject` is defined as `null` in the schema:
> ```js
> user.anObject = {someProperty: 12}; // stores `anObject` as a regular object without `_save()`
> await user._save(); // will save `anObject`
> 
> user.anObject.someProperty = 14;
> // there's no way to save the changed property since there's no `_save()` on `anObject`
> ```
> 
> vs. where `anObject` is defined as `"MyObject"` in the schema:
> ```js
> user.anObject = {someProperty: 12}; // automatically converts `anObject` to a database object with `_save()`
> await user._save(); // will save `anObject`
> 
> user.anObject.someProperty = 14;
> await user.anObject._save(); // will save `anObject.someProperty`
> ```

### 3. Collections

A collection (`Collection<...>`) works in a similar way as an SQL table would behave. Here are the similarities and differences:

| Feature        | `Collection<...>` | SQL table | Example                                                              |
| -------------- | ----------------- | --------- | -------------------------------------------------------------------- |
| Holds objects  | ✅                 | ✅         | The `users` collection/table holds `User` objects.                   |
| Keys are IDs   | ✅                 | ✅         | A `User` object's primary key is their ID.                           |
| Subtables      | ✅                 | ❌         | `users.*.posts` can be a collection of `Post`s, but not a table.     |

SQL tables have nothing to do with FurryDB or AceBase, but they're brought up to help people see the similarities and differences.

Importantly, you should note that AceBase recommends nesting data, so it is generally preferred to define `users.*.posts` instead of `users` and `posts` seperately.

### 4. Interacting with the database

#### 4.0. Example layout

All subsequent examples assume you have this startup code:

```js
const { FurryDB } = require("furrydb");
const db = new FurryDB("my-database", ".", [
  {
    className: "_root",
    fields: {
      users: "Collection<User>" // Collection of `User`s
    }
  },
  {
    className: "User",
    fields: {
      email: null, // `string`
      passwordHash: null, // `string`
      username: null, // `string`
      birthdate: null, // `Date`
      statistics: "Statistics", // `Statistics`
      sessions: "Collection<Session>" // Collection of `Session`s
    }
  },
  {
    className: "Session",
    fields: {
      token: null // `string`
    }
  },
  {
    className: "Statistics",
    fields: {
      postsMade: null, // `number`
      streakDays: null // `number`
    }
  }
]);
```

#### 4.1. Creating an object

There are two ways to create an object: explicitly on a collection, or implicitly on another object.

To create an object on a collection, use `create(values: object): Promise<DBObject>`.
An object will be inserted into the collection with a unique ID, containing the starting values from `values`.

```js
const newUser = await db.root.users.create({
  email: "my@email.com",
  username: "John",
  birthdate: new Date()
});

console.log(`User ${newUser.username} (ID ${newUser._id}) created!`);
```

```
User John (ID mkl5hcb00000wgfj99b27z8b) created!
```

You can also create multiple objects using `createAll(objects: object[]): Promise<DBObject[]>`.

```js
const newUsers = await db.root.users.createAll([{
  email: "my@email.com",
  username: "John",
  birthdate: new Date()
}, {
  email: "my.other@email.com",
  passwordHash: "xxxxxxxxxxxx",
  username: "David"
}]);

for (let i = 0; i < newUsers.length; i++) {
  const user = newUsers[i];
  console.log(`User ${user.username} (ID ${user._id}) created!`);
}
```

```
User John (ID mkl5isdr0000psfjsgaax0va) created!
User David (ID mkl5isdr0001psfj7jkytj89) created!
```

To create a database object on another object, just set the value to a JavaScript object;
FurryDB will automatically convert it to a database object.

```js
newUser.statistics = {postsMade: 2, streakDays: 5}; // thanks to the schema, this is automatically converted to a `DBObject`

console.log(newUser.statistics.constructor.name == "DBObject"); // true
```

```
true
```

#### 4.2. Updating an object

You can save/update an object by calling its `_save(): Promise<DBObject>` function. The function returns the same object.
This will send the recorded changes to the database and clear the list of changes.

```js
newUser.username = "Not John";
newUser.statistics = {postsMade: 2, streakDays: 5};

await newUser._save();

console.log(`${newUser.username} had their data changed on ${new Date(newUser._updatedAt)}`);
```

```
Not John had their data changed on Mon Jan 19 2026 13:56:10 GMT+0100 (Central European Standard Time)
```

A database object is only responsible for its own fields, and thus will only save its own fields, not any nested fields:

```js
newUser.statistics.postsMade++;

await newUser._save(); // this won't update `statistics.postsMade`

await newUser.statistics._save(); // this correctly updates `statistics.postsMade`
```

#### 4.3. Querying objects

You can find objects by calling the `query(): DBQuery` function on a collection to start a query.
You can then call any of its functions to refine your query, and lastly, fetch the results.

Here are the supported functions `DBQuery` supports:
- `less(fieldName: string, value: number | Date): DBQuery`: Field must be less than `value`
- `lessOrEqual(fieldName: string, value: number | Date): DBQuery`: Field must be less than or equal to `value`
- `equals(fieldName: string, value: any): DBQuery`: Field must be equal to `value`
- `notEquals(fieldName: string, value: any): DBQuery`: Field must not be equal to `value`
- `greater(fieldName: string, value: number | Date): DBQuery`: Field must be greater than `value`
- `greaterOrEqual(fieldName: string, value: number | Date): DBQuery`: Field must be greater than or equal to `value`
- `exists(fieldName: string): DBQuery`: Field must exist
- `notExists(fieldName: string): DBQuery`: Field must not exist
- `between(fieldName: string, first: number | Date, last: number | Date): DBQuery`: Field must be greater than `first` and less than `last`
- `notBetween(fieldName: string, first: number | Date, last: number | Date): DBQuery`: Field must be less than `first` or greater than `last`
- `like(fieldName: string, pattern: string): DBQuery`: Field must match `pattern`. Patterns are case-insensitive and can contain wildcards: `*` for 0 or more characters, and `?` for 1 character (pattern `"Th?"` matches `"The"`, not `"That"`; pattern `"Th*"` matches `"the"` and `"That"`)
- `notLike(fieldName: string, pattern: string): DBQuery`: Field must not match `pattern`
- `matches(fieldName: string, regex: RegExp): DBQuery`: Field must match `regex`
- `notMatches(fieldName: string, regex: RegExp): DBQuery`: Field must not match `regex`
- `anyOf(fieldName: string, arr: any[]): DBQuery`: Field must match one of the items in `arr`
- `notAnyOf(fieldName: string, arr: any[]): DBQuery`: Field must not match any of the items in `arr`
- `contains(fieldName: string, value: any): DBQuery`: Field (which is an array) must contain `value`
- `notContains(fieldName: string, value: any): DBQuery`: Field (which is an array) must not contain `value`
- `orderAscending(fieldName: string): DBQuery`: Sort the results by this field in ascending order
- `orderDescending(fieldName: string): DBQuery`: Sort the results by this field in descending order
- `limit(count): DBQuery`: Limit the results to `count` items maximum
- `offset(count): DBQuery`: Skip `count` items from the results
- `count(): Promise<number>`: End the query and count all items
- `exists(): Promise<boolean>`: End the query and check if the query found a match
- `remove(): Promise`: End the query and remove all matched items
- `execute(): Promise<DBObject[]>`: End the query and return all matched items
- `executeFirst(): Promise<DBObject>`: End the query and return the first matched item (automatically sets a limit of `1`)

```js
// find the first user with the username "Not John"
const foundUser = await db.root.users.query().equals("username", "Not John").executeFirst();

console.log(foundUser.username);
```

```
Not John
```

```js
// check if a user exists that was born before the current time
console.log(await db.root.users.query().less("birthdate", new Date()).exists());
```

```
true
```

```js
// get 3 users sorted by creation date (most recent to least recent)
const users = await db.root.users.query().limit(3).orderDescending("_createdAt").execute();

for (let i = 0; i < users.length; i++) {
  const user = users[i];

  console.log(`${user.username}: ${user._id} - ${new Date(user._createdAt)}`);
}
```

```
Not John: mkl659jb0000ggfjb4jh01xk - Mon Jan 19 2026 13:56:09 GMT+0100 (Central European Standard Time)
John: mkl5nfij00003wfjk5r08tie - Mon Jan 19 2026 13:42:17 GMT+0100 (Central European Standard Time)
John: mkl5n5xo0000b4fjnu742yd1 - Mon Jan 19 2026 13:42:05 GMT+0100 (Central European Standard Time)
```

```js
// get every user with either the username "Not John" or "David"
const users = await db.root.users.query().anyOf("username", ["Not John", "David"]).execute();

for (let i = 0; i < users.length; i++) {
  const user = users[i];

  console.log(`${user.username}: ${user._id}`);
}
```

```
David: mkl5isdr0001psfj7jkytj89
Not John: mkl659jb0000ggfjb4jh01xk
```

#### 4.4. Querying a nested collection

AceBase (and thus FurryDB) recommends nesting data, meaning you can have a setup like `users.*.sessions.*`, which the example does have. 

If you want to get all sessions from a user without fetching the user itself, you can use the `ref(id: string): DBObject` function. All it does is return an empty DBObject that only has the collections set. For example, using the function on the users collection would give back a DBObject that has no properties set apart from `sessions`, as it is a collection. No data is fetched from the database.

```js
// create a session under `users.mkl5isdr0001psfj7jkytj89.sessions` without fetching the user
const emptyUser = db.root.users.ref("mkl5isdr0001psfj7jkytj89");

await emptyUser.sessions.create({token: "test-token"});

// count all sessions from the user
console.log(await emptyUser.sessions.query().count());
```

```
1
```

If you want to find all sessions that exist, regardless of the user, you can also do this using FurryDB by using the `_ANY_` property. `_ANY_` is actually just an alias for `ref("*")`, so if you prefer, you can also call that. Unlike `ref(...)`, `_ANY_` is static, so anything you do to that object will persist (but you should not have to change anything on the object, as it doesn't refer to anything).

**Note:** AceBase **requires an index to be made** beforehand. You **must** create an index in order for wildcards to work.

```js
// create an index
await db.root.users._ANY_.sessions.createIndex("_id");

// count all sessions from all users
console.log(await db.root.users._ANY_.sessions.query().count());

// this does the same and also works
console.log(await db.root.users.ref("*").sessions.query().count());
```

```
1
1
```