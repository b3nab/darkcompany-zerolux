//! A kernel for a module's tests, with the `testing` feature: it keeps the values and secrets the
//! module keeps, hears whom it tells what, and runs a test's code with a context as the kernel
//! gives one.
//!
//! ```ignore
//! let kernel = Kernel::new();
//! let result = with_context(kernel, &folder, move |context| module.action(context, ...));
//! ```

use std::{
    collections::HashMap,
    ffi::c_void,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicPtr, Ordering},
        mpsc,
    },
};

use crate::{Caller, Context, Extension, Host, Instance, Value, json, serde_json};

/// A kernel for one test: what the module keeps, whom it told what, and what it published.
#[derive(Default)]
pub struct Kernel {
    pub values: Mutex<HashMap<String, Value>>,
    pub secrets: Mutex<HashMap<String, Value>>,
    pub told: Mutex<Vec<(String, String)>>,
    pub published: Mutex<Vec<(String, Value)>>,
    /// What answers what the kernel does not keep itself, as another extension's point or
    /// actions: its result, or what went wrong.
    pub others: Mutex<Option<Others>>,
    instance: AtomicPtr<Instance>,
    answers: Mutex<Option<mpsc::Sender<Value>>>,
}

/// Answers a method and its parameters, as the rest of the workspace would.
pub type Others = Box<dyn Fn(&str, &Value) -> Result<Value, String> + Send + Sync>;

impl Kernel {
    /// A kernel that lives as long as the test.
    pub fn new() -> &'static Self {
        Box::leak(Box::default())
    }

    /// The same, with what answers the rest.
    pub fn with_others(
        others: impl Fn(&str, &Value) -> Result<Value, String> + Send + Sync + 'static,
    ) -> &'static Self {
        let kernel = Self::new();
        *kernel.others.lock().expect("others") = Some(Box::new(others));
        kernel
    }
}

extern "C" fn send(kernel: *const c_void, message: *const u8, length: usize) {
    let kernel = unsafe { &*kernel.cast::<Kernel>() };
    let message: Value =
        serde_json::from_slice(unsafe { std::slice::from_raw_parts(message, length) })
            .expect("a message is JSON");
    let Some(method) = message["method"].as_str() else {
        // The answer to what the kernel asked.
        if let Some(answers) = kernel.answers.lock().expect("answers").as_ref() {
            let _ = answers.send(message);
        }
        return;
    };
    let Some(id) = message.get("id").cloned() else {
        return;
    };
    let params = &message["params"];
    let key = |name: &str| params[name].as_str().unwrap_or_default().to_owned();
    let keep = |map: &Mutex<HashMap<String, Value>>, name: String| {
        let mut map = map.lock().expect("kept");
        if params["value"].is_null() {
            map.remove(&name);
        } else {
            map.insert(name, params["value"].clone());
        }
        json!({})
    };
    let read = |map: &Mutex<HashMap<String, Value>>, name: String| json!({"value": map.lock().expect("kept").get(&name).cloned().unwrap_or(Value::Null)});
    let result = match method {
        "values.get" => read(&kernel.values, key("key")),
        "values.set" => keep(&kernel.values, key("key")),
        "values.list" => {
            let prefix = key("prefix");
            let keys: Vec<String> = kernel
                .values
                .lock()
                .expect("kept")
                .keys()
                .filter(|known| known.starts_with(&prefix))
                .cloned()
                .collect();
            json!({"keys": keys})
        }
        "secrets.get" => read(&kernel.secrets, key("name")),
        "secrets.set" => keep(&kernel.secrets, key("name")),
        "events.publish" => {
            kernel
                .published
                .lock()
                .expect("published")
                .push((key("name"), params["payload"].clone()));
            json!({})
        }
        "agents.tell" => {
            kernel
                .told
                .lock()
                .expect("told")
                .push((key("actor_id"), key("text")));
            json!({"session_id": "session-1"})
        }
        other => match kernel.others.lock().expect("others").as_ref() {
            Some(others) => match others(other, params) {
                Ok(result) => result,
                Err(error) => {
                    return reply(
                        kernel,
                        json!({"id": id, "error": {"code": -32000, "message": error}}),
                    );
                }
            },
            None => json!({}),
        },
    };
    reply(kernel, json!({"id": id, "result": result}));
}

fn reply(kernel: &Kernel, answer: Value) {
    let instance = unsafe { &*kernel.instance.load(Ordering::SeqCst) };
    instance.receive(answer.to_string().as_bytes());
}

/// A module that runs what a test gives it, with its context.
struct Probe<F>(F);

impl<F: Fn(&Context) -> Result<Value, String> + Send + Sync + 'static> Extension for Probe<F> {
    fn initialize(&self, _context: &Context) -> Result<Value, String> {
        Ok(json!({}))
    }

    fn action(&self, context: &Context, _: &str, _: Value, _: Caller) -> Result<Value, String> {
        (self.0)(context)
    }
}

/// Runs `work` with a module's context, as the kernel gives one: its values and secrets in
/// `kernel`, its own folder `folder`; what `work` gives, or its error.
pub fn with_context(
    kernel: &'static Kernel,
    folder: &Path,
    work: impl Fn(&Context) -> Result<Value, String> + Send + Sync + 'static,
) -> Result<Value, String> {
    let host = Host {
        kernel: (kernel as *const Kernel).cast(),
        send,
    };
    let instance: &'static Instance =
        Box::leak(Box::new(Instance::new(Arc::new(Probe(work)), &host)));
    kernel
        .instance
        .store((instance as *const Instance).cast_mut(), Ordering::SeqCst);
    let (answers, answered) = mpsc::channel();
    *kernel.answers.lock().expect("answers") = Some(answers);
    let ask = |id: u64, method: &str, params: Value| {
        instance.receive(
            json!({"id": id, "method": method, "params": params})
                .to_string()
                .as_bytes(),
        );
        answered.recv().expect("the module answers")
    };
    ask(
        1,
        "initialize",
        json!({"extension": {"id": "test.module", "version": "0.0.1"},
            "folder": folder, "storage": "", "settings": {}}),
    );
    let answer = ask(
        2,
        "action.run",
        json!({"action": "probe", "input": {}, "caller": {}}),
    );
    match answer.get("error") {
        Some(error) => Err(error["message"].as_str().unwrap_or_default().to_owned()),
        None => Ok(answer["result"].clone()),
    }
}
