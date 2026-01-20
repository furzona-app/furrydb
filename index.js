const { AceBase, DataReference } = require("acebase");

class FurryDB {
  #acebase;
  root;
  schemas;

  constructor(name, path, schemas) {
    this.#acebase = new AceBase(name, {storage: {path}});
    this.schemas = {};

    for (let i = 0; i < schemas.length; i++) {
      const schema = {...schemas[i]};
      schema.fields._id = null;
      schema.fields._createdAt = null;
      schema.fields._updatedAt = null;
      this.schemas[schema.className] = schema;
    }

    this.root = new DBObject(this, this.#acebase.root, this.schemas["_root"], null);
  }

  async __as(ref, schema, parent, directParent, optionalFields) {
    return await new DBObject(this, ref, schema, parent, directParent)._sync(optionalFields);
  }

  async __createIndex(ref, fieldName, options) {
    await this.#acebase.indexes.create(ref.path, fieldName, options);
  }
}

class DBObject {
  #db;
  #ref;
  #schema;
  #changedFields;
  _className;
  _parent;
  _directParent;
  _path;
  _values;

  constructor(db, ref, schema, parent, directParent) {
    this.#db = db;
    this.#ref = ref;
    this.#schema = schema;
    this.#changedFields = [];
    this._className = schema.className;
    this._parent = parent;
    this._directParent = directParent ?? parent;
    this._path = ref.path;
    this._values = {};
    
    const fieldNames = Object.keys(this.#schema.fields);
    
    for (let i = 0; i < fieldNames.length; i++) {
      const fieldName = fieldNames[i];
      const fieldType = this.#schema.fields[fieldName];

      if (typeof fieldType == "string" && fieldType.startsWith("Collection<") && fieldType.endsWith(">")) {
        const subType = fieldType.substring(11, fieldType.length - 1);

        this.#configure(fieldName, new DBCollection(this.#db, this.#ref.child(fieldName), this.#db.schemas[subType], this));
      }
    }

    this.#changedFields.length = 0;
  }

  #configure(name, val) {
    const descriptor = Object.getOwnPropertyDescriptor(this, name);

    if (descriptor && descriptor.get && descriptor.set) {
      descriptor.set(val);
    } else {
      const fieldType = this.#schema.fields[name];
      const DBObject$this = this;
      let actualValue = null;

      Object.defineProperty(this, name, {
        get() {
          return actualValue;
        },
        set(v) {
          if (actualValue !== v) {
            if (typeof v == "object" && !(v instanceof DBObject) && typeof fieldType == "string" && (!fieldType.startsWith("Collection<") || !fieldType.endsWith(">"))) {
              actualValue = new DBObject(DBObject$this.#db, DBObject$this.#ref.child(name), DBObject$this.#db.schemas[fieldType], DBObject$this);
            } else if (typeof v != "function") {
              actualValue = v ?? null;
            } else {
              actualValue = null;
            }

            this._values[name] = actualValue;
            
            DBObject$this.#changedFields.push(name);
          }
        },
        enumerable: true,
        configurable: false
      });
      
      this[name] = val;
    }
  }

  _overwriteLocally(newValues, create) {
    const fieldNames = Object.keys(this.#schema.fields);
    const ref = create instanceof DataReference ? create : this.#ref;

    if (create) {
      const time = Date.now();
      newValues._id ??= this._directParent?._id ?? null;
      newValues._createdAt = time;
      newValues._updatedAt = time;
    }
    
    for (let i = 0; i < fieldNames.length; i++) {
      const fieldName = fieldNames[i];
      const fieldType = this.#schema.fields[fieldName];

      if (typeof fieldType != "string") {
        this.#configure(fieldName, newValues[fieldName] ?? null);
      } else if (!fieldType.startsWith("Collection<") || !fieldType.endsWith(">")) {
        if (newValues[fieldName] != null) {
          this.#configure(fieldName, new DBObject(this.#db, ref.child(fieldName), this.#db.schemas[fieldType], this));
          this[fieldName]._overwriteLocally(newValues[fieldName], create ? ref.child(fieldName) : undefined);
        } else {
          this.#configure(fieldName, null);
        }
      }
    }

    this.#changedFields.length = 0;
  }

  async _sync(optionalFields) {
    const fieldsToGet = [];
    const fieldsAsObjects = [];
    const fieldNames = Object.keys(this.#schema.fields);
    optionalFields ??= [];

    if (optionalFields.filter((f) => !f.includes(".")).length == 0) {
      optionalFields.push(...fieldNames);
    }
    
    for (let i = 0; i < fieldNames.length; i++) {
      const fieldName = fieldNames[i];
      const fieldType = this.#schema.fields[fieldName];

      if (optionalFields.includes(fieldName)) {
        if (typeof fieldType != "string") {
          fieldsToGet.push(fieldName);
        } else if (!fieldType.startsWith("Collection<") || !fieldType.endsWith(">")) {
          const subfields = optionalFields.filter((f) => f.startsWith(fieldName + ".")).map((f) => f.replaceAll(".", "/"));

          fieldsToGet.push(fieldName, ...subfields);
          fieldsAsObjects.push(fieldName);
        }
      }
    }

    let newValues = fieldsToGet.length > 0 ? await this.#ref.get({include: fieldsToGet}) : {val: () => ({})};
    if (fieldsToGet.length == 0 ? !(await this.#ref.exists()) : !newValues.exists()) {
      return null;
    }

    newValues = newValues.val();
    
    for (let i = 0; i < fieldsToGet.length; i++) {
      const fieldName = fieldsToGet[i];
      if (fieldName.includes("/")) {
        continue;
      }

      if (fieldsAsObjects.includes(fieldName)) {
        const fieldType = this.#schema.fields[fieldName];

        if (newValues[fieldName] != null) {
          this.#configure(fieldName, new DBObject(this.#db, this.#ref.child(fieldName), this.#db.schemas[fieldType], this));
          this[fieldName]._overwriteLocally(newValues[fieldName]);
        } else {
          this.#configure(fieldName, null);
        }
      } else {
        this.#configure(fieldName, newValues[fieldName] ?? null);
      }
    }
    
    this.#changedFields.length = 0;

    return this;
  }

  async _save() {
    if (this.#changedFields.length == 0) {
      return this;
    }
    
    if (this.#changedFields.length == 1) {
      const fieldName = this.#changedFields[0];

      if (this[fieldName] instanceof DBCollection) {
        throw new Error("Overwriting a collection is not possible, these are predefined in the schema");
      }

      this._values[fieldName] = this[fieldName];
      await this.#ref.child(fieldName).update(this[fieldName] instanceof DBObject ? this[fieldName]._values : this[fieldName]);

      return this;
    }

    const obj = {_updatedAt: Date.now()};
    this._updatedAt = obj._updatedAt;

    for (let i = 0; i < this.#changedFields.length; i++) {
      const fieldName = this.#changedFields[0];

      if (this[fieldName] instanceof DBCollection) {
        throw new Error("Overwriting a collection is not possible, these are predefined in the schema");
      }
      
      this._values[fieldName] = this[fieldName];
      obj[fieldName] = this[fieldName] instanceof DBObject ? this[fieldName]._values : this[fieldName];
    }

    await this.#ref.update(obj);

    return this;
  }

  _keys() {
    return Object.keys(this.#schema.fields);
  }
}

class DBCollection {
  #db;
  #ref;
  #schema;
  className;
  itemClassName;
  parent;
  path;
  _ANY_;

  constructor(db, ref, schema, parent) {
    this.#db = db;
    this.#ref = ref;
    this.#schema = schema;
    this.className = `Collection<${schema.className}>`
    this.itemClassName = schema.className;
    this.parent = parent;
    this.path = ref.path;
    this._ANY_ = this.ref("*");
  }

  async get(id, optionalFields) {
    return await this.#db.__as(this.#ref.child(id), this.#schema, this.parent, this, optionalFields);
  }

  ref(id) {
    return new DBObject(this.#db, this.#ref.child(id), this.#schema, this.parent, this);
  }

  async create(values) {
    const obj = {...(values ?? {})};
    obj._id = this.#ref.push().key;

    const result = new DBObject(this.#db, this.#ref.child(obj._id), this.#schema, this.parent, this);
    result._overwriteLocally(obj, true);

    await this.#ref.update({
      [obj._id]: obj
    });

    return result;
  }

  async createAll(objects) {
    const vals = {};
    const results = [];

    for (let i = 0; i < objects.length; i++) {
      const time = Date.now();
      const obj = objects[i];
      obj._id = this.#ref.push().key;
      obj._createdAt = time;
      obj._updatedAt = time;
      vals[obj._id] = obj;

      const result = new DBObject(this.#db, this.#ref.child(obj._id), this.#schema, this.parent, this);
      result._overwriteLocally(obj);
      results.push(result);
    }

    await this.#ref.update(vals);

    return results;
  }

  query() {
    return new DBQuery(this.#db, this.#schema, this.parent, this.#ref.query());
  }

  async createIndex(fieldName, options) {
    await this.#db.__createIndex(this.#ref, fieldName, options);
  }
}

class DBQuery {
  #db;
  #schema;
  #query;
  className;
  itemClassName;
  parent;
  
  constructor(db, schema, parent, query) {
    this.#db = db;
    this.#schema = schema;
    this.#query = query;
    this.className = `Collection<${schema.className}>`
    this.itemClassName = schema.className;
    this.parent = parent;
  }
  
  less(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "<", value));
  }
  
  lessOrEqual(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "<=", value));
  }
  
  equals(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "==", value));
  }
  
  notEquals(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "!=", value));
  }
  
  greater(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "<", value));
  }
  
  greaterOrEqual(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "<=", value));
  }
  
  exists(fieldName) {
    return this.#sub(this.#query.filter(fieldName, "exists"));
  }
  
  notExists(fieldName) {
    return this.#sub(this.#query.filter(fieldName, "!exists"));
  }
  
  between(fieldName, first, last) {
    return this.#sub(this.#query.filter(fieldName, "between", [first, last]));
  }
  
  notBetween(fieldName, first, last) {
    return this.#sub(this.#query.filter(fieldName, "!between", [first, last]));
  }
  
  like(fieldName, pattern) {
    return this.#sub(this.#query.filter(fieldName, "like", pattern));
  }
  
  notLike(fieldName, pattern) {
    return this.#sub(this.#query.filter(fieldName, "!like", pattern));
  }
  
  matches(fieldName, regex) {
    return this.#sub(this.#query.filter(fieldName, "matches", regex));
  }
  
  notMatches(fieldName, regex) {
    return this.#sub(this.#query.filter(fieldName, "!matches", regex));
  }
  
  anyOf(fieldName, arr) {
    return this.#sub(this.#query.filter(fieldName, "in", arr));
  }
  
  notAnyOf(fieldName, arr) {
    return this.#sub(this.#query.filter(fieldName, "!in", arr));
  }
  
  contains(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "contains", value));
  }
  
  notContains(fieldName, value) {
    return this.#sub(this.#query.filter(fieldName, "!contains", value));
  }

  orderAscending(fieldName) {
    return this.#sub(this.#query.sort(fieldName, true));
  }

  orderDescending(fieldName) {
    return this.#sub(this.#query.sort(fieldName, false));
  }

  limit(count) {
    return this.#sub(this.#query.take(count));
  }

  offset(count) {
    return this.#sub(this.#query.skip(count));
  }

  async count() {
    return await this.#query.count();
  }

  async exists() {
    return await this.#query.exists();
  }

  async remove() {
    await this.#query.remove();
  }

  async execute() {
    const results = await this.#query.get();
    const finished = [];

    for (let i = 0; i < results.length; i++) {
      const result = results[i];

      const obj = new DBObject(this.#db, result.ref, this.#schema, this.parent, this);
      obj._overwriteLocally(result.val());
      finished.push(obj);
    }

    return finished;
  }
  
  async executeFirst() {
    return (await this.limit(1).execute())[0];
  }

  #sub(query) {
    return new DBQuery(this.#db, this.#schema, this.parent, query);
  }
}

module.exports = {
  FurryDB
};